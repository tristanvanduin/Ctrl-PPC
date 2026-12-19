// De stand van de analysewachtrij (migratie 145) voor de platformbeheerder: Beheer (components/beheer/analyse-wachtrij.tsx)
// en de meldingenbel (lib/scheduler/wachtrij-meldingen.ts). Alleen vereisPlatform: de rijen zijn van ALLE bureaus, met
// de budgetstand van de sleutel.
//
// PATCH zet alleen het plafond (0-32; 0 = pauze). Het plafond bepaalt hoeveel analyses er tegelijk geld uitgeven: een
// betaalschakelaar (lib/auth/betaalschakelaars.ts, id analyse-plafond), dus vereisPlatform VÓÓR het lezen van de body.
// `effectief` (de rem) gaat mee naar het nieuwe plafond, behalve tijdens het afkoelen: dan hoogstens wat de rem nu toelaat
// (effectiefNaNieuwPlafond; review 19 december 2026: het plafond zetten omzeilde anders de rem). Nooit onder 1. De
// schrijfactie geldt alleen als effectief en afkoelen_tot nog zijn wat gelezen werd (een melding tussendoor wint; drie
// pogingen).
//
// Zonder 145: GET zegt `beschikbaar: false` (geen fout), PATCH 503.

import { NextRequest } from "next/server";
import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { maakWachtrijDb, wachtrijVlagAan } from "@/lib/scheduler/wachtrij-db";
import { maakStand } from "@/lib/scheduler/wachtrij-stand";
import { wachtrijMeldingen } from "@/lib/scheduler/wachtrij-meldingen";
import { MAX_PLAFOND, effectiefNaNieuwPlafond } from "@/lib/scheduler/wachtrij-kern";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export async function GET() {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });
  try {
    const db = maakWachtrijDb(admin);
    const vlag = wachtrijVlagAan();
    const beschikbaarheid = await db.beschikbaarheid();
    if (beschikbaarheid === "fout") return Response.json({ error: "De analysewachtrij is nu niet te lezen." }, { status: 503 });
    if (beschikbaarheid === "nee") return Response.json({ beschikbaar: false, vlag, stand: null, meldingen: [] });
    const nu = Date.now();
    const [rijen, cap, handmatig] = await Promise.all([db.rijen(nu), db.capaciteit(), db.handmatigLopend(nu).catch(() => 0)]);
    const stand = maakStand(rijen, cap, handmatig, nu);
    return Response.json({ beschikbaar: true, vlag, stand, meldingen: vlag ? wachtrijMeldingen(stand, nu) : [] });
  } catch (e) {
    return rustigFoutAntwoord("admin-analyse-wachtrij", e, 500, { isPlatform: true });
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;
  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });
  let nieuwPlafond: number;
  try {
    const body = (await request.json()) as { plafond?: unknown };
    nieuwPlafond = Number(body.plafond);
  } catch {
    return Response.json({ error: "Verwacht: { plafond: 0-32 }" }, { status: 400 });
  }
  if (!Number.isInteger(nieuwPlafond) || nieuwPlafond < 0 || nieuwPlafond > MAX_PLAFOND) return Response.json({ error: `Het plafond is een geheel getal van 0 tot en met ${MAX_PLAFOND}.` }, { status: 400 });
  const db = maakWachtrijDb(admin);
  if ((await db.beschikbaarheid()) !== "ja") return Response.json({ error: "De analysewachtrij staat er nog niet (migratie 145) of is nu niet te lezen." }, { status: 503 });
  try {
    for (let poging = 0; poging < 3; poging++) {
      const cap = await db.capaciteit();
      if (!cap) return Response.json({ error: "De capaciteitsrij ontbreekt (migratie 145)." }, { status: 503 });
      const nu = Date.now();
      const effectief = effectiefNaNieuwPlafond(cap, nieuwPlafond, nu);
      let vraag = admin.from("analyse_capaciteit").update({ plafond: nieuwPlafond, effectief, updated_at: new Date(nu).toISOString() })
        .eq("id", 1).eq("effectief", cap.effectief);
      vraag = cap.afkoelen_tot === null ? vraag.is("afkoelen_tot", null) : vraag.eq("afkoelen_tot", new Date(cap.afkoelen_tot).toISOString());
      const { data, error } = await vraag.select("id");
      if (error) return rustigFoutAntwoord("admin-analyse-wachtrij", error, 500, { isPlatform: true });
      if ((data ?? []).length > 0) return Response.json({ ok: true, plafond: nieuwPlafond, effectief });
    }
    return Response.json({ error: "De rem veranderde tijdens het opslaan; probeer het opnieuw." }, { status: 409 });
  } catch (e) {
    return rustigFoutAntwoord("admin-analyse-wachtrij", e, 500, { isPlatform: true });
  }
}
