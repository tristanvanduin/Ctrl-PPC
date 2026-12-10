// Het MCC van de Google Ads-bureaukoppeling: lezen (met de managers waaruit te kiezen is) en wijzigen.
// Alle regels staan in lib/tenancy/google-accountkeuze.ts; deze route doet alleen HTTP. Het bureau komt
// uit de sessie (toegangGoogleAccountkeuze), nooit uit het verzoek; de middleware eist op
// /api/connections al connection:manage (lib/auth/roles.ts, API_RULES). Geen antwoord bevat een token
// of een ruwe Google-fout.
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { lijstDepsOnderPlafond } from "@/lib/tenancy/google-lijst-plafond";
import { leesMccKeuze, normaliseerGoogleId, toegangGoogleAccountkeuze, wijzigMcc } from "@/lib/tenancy/google-accountkeuze";

export const dynamic = "force-dynamic";
// Hoogstens 100 rechtstreeks toegankelijke klanten, 5 tegelijk, plus de lijst onder het nieuwe MCC.
export const maxDuration = 60;

export async function GET() {
  const toegang = toegangGoogleAccountkeuze(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  // Live (de lijst van Google) onder het dagplafond van lib/sync/quotum.ts; boven het plafond een rustige zin.
  const plafond = lijstDepsOnderPlafond(db, toegang.agencyId, "instellingen_mcc");
  const uit = await leesMccKeuze(db, toegang.agencyId, plafond.deps);
  const nietNu = plafond.melding();
  if (!uit.ok && nietNu) return Response.json({ error: nietNu, reden: "niet_nu" }, { status: 503 });
  if (!uit.ok) return Response.json({ error: uit.error, reden: uit.reden ?? null }, { status: uit.status });
  return Response.json({
    mcc: uit.mcc, mccInLijst: uit.mccInLijst, managers: uit.managers,
    aantalRechtstreeks: uit.aantalRechtstreeks, afgekapt: uit.afgekapt, overgeslagen: uit.overgeslagen, gesloten: uit.gesloten,
    keuze: uit.keuze ?? null, andereTopMccs: uit.andereTopMccs ?? 0,
  });
}

export async function PUT(request: Request) {
  const toegang = toegangGoogleAccountkeuze(await getAuthUser());
  if (!toegang.ok) return Response.json({ error: toegang.error }, { status: toegang.status });
  const db = getSupabaseAdmin();
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  let invoer: { mcc?: unknown; bevestig?: unknown };
  try {
    invoer = (await request.json()) as { mcc?: unknown; bevestig?: unknown };
  } catch {
    return Response.json({ error: "Onleesbaar verzoek" }, { status: 400 });
  }
  if (!invoer || typeof invoer !== "object") return Response.json({ error: "Onleesbaar verzoek" }, { status: 400 });
  const mcc = invoer.mcc === null ? null : normaliseerGoogleId(invoer.mcc);
  if (invoer.mcc !== null && mcc === null) return Response.json({ error: "Het MCC is geen 10 cijfers" }, { status: 400 });

  const uit = await wijzigMcc(db, toegang.agencyId, mcc, invoer.bevestig === true);
  if (!uit.ok) {
    return Response.json(
      { error: uit.error, reden: uit.reden ?? null, ...(uit.nietBereikbaar ? { nietBereikbaar: uit.nietBereikbaar } : {}) },
      { status: uit.status },
    );
  }
  return Response.json({ ok: true, mcc: uit.mcc });
}
