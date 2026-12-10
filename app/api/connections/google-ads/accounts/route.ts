// De Google Ads-accounts onder het MCC van het bureau: lezen (met per account zijn stand) en als klant
// van HET EIGEN bureau vastleggen in `accounts`. Alle regels staan in lib/tenancy/google-accountkeuze.ts
// (eigen bureau uit de sessie, alleen de verse serverlijst, ander bureau geweigerd, één account per
// klant); deze route doet alleen HTTP. Geen antwoord bevat een token of een ruwe Google-fout.
import { lijstDepsOnderPlafond } from "@/lib/tenancy/google-lijst-plafond";
import { after } from "next/server";
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesAccountsVoorKeuze, toegangGoogleAccountkeuze, valideerKeuzes, verwerkAccountKeuzes } from "@/lib/tenancy/google-accountkeuze";
import { planEersteSync } from "@/lib/sync/eerste-sync";

export const dynamic = "force-dynamic";
// Een verse Google-lijst plus hoogstens 200 inserts na elkaar, en daarna (na het antwoord, in after())
// de eerste syncs van de nieuwe klanten: after() loopt binnen DEZE maxDuration (lib/sync/eerste-sync.ts).
// 300 s: hoogstens drie syncs van tot 120 s, twee tegelijk. /api/sync/cron draait al met 600, dus het plan kan het.
export const maxDuration = 300;

export async function GET() {
  const toegang = toegangGoogleAccountkeuze(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  // Live (de lijst van Google) onder het dagplafond van lib/sync/quotum.ts; boven het plafond een rustige zin.
  const plafond = lijstDepsOnderPlafond(db, toegang.agencyId, "instellingen_accounts");
  const uit = await leesAccountsVoorKeuze(db, toegang.agencyId, plafond.deps);
  const nietNu = plafond.melding();
  if (!uit.ok && nietNu) return Response.json({ error: nietNu, reden: "niet_nu" }, { status: 503 });
  if (!uit.ok) return Response.json({ error: uit.error, reden: uit.reden ?? null }, { status: uit.status });
  return Response.json({ mcc: uit.mcc, accounts: uit.accounts, afgekapt: uit.afgekapt, overgeslagen: uit.overgeslagen, gesloten: uit.gesloten, geheugen: uit.geheugen === true });
}

export async function POST(request: Request) {
  const startMs = Date.now();
  const user = await getAuthUser();
  const toegang = toegangGoogleAccountkeuze(user);
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  let invoer: unknown;
  try {
    invoer = await request.json();
  } catch {
    return Response.json({ error: "Onleesbaar verzoek" }, { status: 400 });
  }
  const keuzes = valideerKeuzes(invoer);
  if (!keuzes.ok) return Response.json({ error: keuzes.error }, { status: 400 });

  const uit = await verwerkAccountKeuzes(db, { agencyId: toegang.agencyId, scope: toegang.scope, gebruikerId: user?.id ?? null }, keuzes.keuzes);
  if (!uit.ok) return Response.json({ error: uit.error, reden: uit.reden ?? null }, { status: uit.status });
  // Nieuwe klanten krijgen hun eerste sync vanzelf, op de achtergrond: niemand hoeft per klant te klikken.
  // Hier wordt alleen gecontroleerd en de plaats vastgelegd (een paar korte queries); de syncs zelf lopen
  // in after(). Wat er nu niet in past (aantal, quota, koppeling), pakt de nachtsync op.
  const eersteSync = await planEersteSync(db, { agencyId: toegang.agencyId, resultaten: uit.resultaten, startMs, maxDurationMs: maxDuration * 1000 }, after);
  return Response.json({ resultaten: uit.resultaten, eersteSync });
}
