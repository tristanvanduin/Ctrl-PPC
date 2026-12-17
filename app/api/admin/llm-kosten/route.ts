// Kosten van het AI-verbruik, deze maand en vorige maand, per bureau en per niveau en stap, met het
// budgetsignaal per bureau en de modelkeuze per niveau onder het actieve databeleid.
//
// Alleen voor de platformbeheerder (vereisPlatform): dit zijn bedragen van alle bureaus naast
// elkaar, plus de stand van de OpenRouter-sleutel van het platform. user:manage alleen liet de admin
// van elk bureau ze lezen (Supabase-veiligheidsonderzoek, A2).
//
// select("*") op llm_usage en agencies, bewust: zolang migratie 113 niet gedraaid is, bestaan
// niveau, kosten_bron en llm_maandbudget_eur niet, en een expliciete kolomlijst zou dan een fout
// geven in plaats van "niveau onbekend" en "geen budget".

import { vereisPlatform } from "@/lib/auth/bureaugrens";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { bouwKostenOverzicht, vorigeMaandStart, type BureauRij, type KostenRij } from "@/lib/analysis/llm-kosten-overzicht";
import { actiefDatabeleid } from "@/lib/analysis/llm-router";
import { registratieOverzicht, beslisOverzicht } from "@/lib/analysis/model-registratie";
import { haalSleutelStand } from "@/lib/analysis/openrouter-client";
import { sleutelStand, type SleutelStand } from "@/lib/analysis/openrouter-sleutel";
import { getOpenRouterKey } from "@/lib/analysis/helpers";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { korteTechnischeRegel } from "@/lib/google-db/rustige-fout";

// De stand van de OpenRouter-sleutel; een fout hier mag het kostenoverzicht niet breken.
async function sleutel(): Promise<SleutelStand | { fout: string }> {
  const key = getOpenRouterKey();
  if (!key) return { fout: "Geen OpenRouter-sleutel gezet." };
  try { return sleutelStand(await haalSleutelStand(key)); }
  catch (e) { console.error(`[admin/llm-kosten] sleutelstand: ${e instanceof Error ? e.message : String(e)}`); return { fout: korteTechnischeRegel(e) }; }
}

export async function GET() {
  const auth = await vereisPlatform();
  if (auth instanceof Response) return auth;

  const admin = getSupabaseAdmin();
  if (!admin) return Response.json({ error: "SUPABASE_SERVICE_ROLE_KEY ontbreekt server-side" }, { status: 500 });

  const nu = new Date();
  try {
    const [{ rijen, afgekapt }, bureaus, sleutelstand] = await Promise.all([
      alleRijen<KostenRij>(
        (van, tot) => admin.from("llm_usage").select("*").gte("created_at", vorigeMaandStart(nu)).order("id", { ascending: true }).range(van, tot),
        "llm_usage (kostenoverzicht)",
        { max: 200_000 },
      ),
      admin.from("agencies").select("*"),
      sleutel(),
    ]);
    if (bureaus.error) return rustigFoutAntwoord("api/admin/llm-kosten", bureaus.error, 500, { isPlatform: true });
    const beleid = actiefDatabeleid();
    return Response.json({
      ...bouwKostenOverzicht(rijen, (bureaus.data ?? []) as BureauRij[], nu),
      afgekapt,
      databeleid: beleid,
      niveaus: registratieOverzicht(beleid),
      // Het beslisniveau apart: een ander protocol (Decisions API), en alleen achter een instelling.
      beslissen: beslisOverzicht(beleid),
      sleutel: sleutelstand,
    });
  } catch (e) {
    return rustigFoutAntwoord("api/admin/llm-kosten", e, 500, { isPlatform: true });
  }
}
