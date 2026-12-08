// De Google Ads-accounts onder het MCC van het bureau: lezen (met per account zijn stand) en als klant
// van HET EIGEN bureau vastleggen in `accounts`. Alle regels staan in lib/tenancy/google-accountkeuze.ts
// (eigen bureau uit de sessie, alleen de verse serverlijst, ander bureau geweigerd, één account per
// klant); deze route doet alleen HTTP. Geen antwoord bevat een token of een ruwe Google-fout.
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesAccountsVoorKeuze, toegangGoogleAccountkeuze, valideerKeuzes, verwerkAccountKeuzes } from "@/lib/tenancy/google-accountkeuze";

export const dynamic = "force-dynamic";
// Een verse Google-lijst plus hoogstens 200 inserts na elkaar.
export const maxDuration = 120;

export async function GET() {
  const toegang = toegangGoogleAccountkeuze(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  const uit = await leesAccountsVoorKeuze(db, toegang.agencyId);
  if (!uit.ok) return Response.json({ error: uit.error, reden: uit.reden ?? null }, { status: uit.status });
  return Response.json({ mcc: uit.mcc, accounts: uit.accounts, afgekapt: uit.afgekapt, overgeslagen: uit.overgeslagen, gesloten: uit.gesloten, geheugen: uit.geheugen === true });
}

export async function POST(request: Request) {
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
  return Response.json({ resultaten: uit.resultaten });
}
