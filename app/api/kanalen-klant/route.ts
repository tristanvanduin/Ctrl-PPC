// Welke kanalen er bij een klant hangen (Meta, LinkedIn, Microsoft), voor de regel in de Instellingen van de klant met
// de link naar het scherm Koppelingen. Alleen ja/nee per kanaal: geen account-id, geen bewijs. Recht client:read met
// de klantscope (vereisKlantToegangUitBody; de middleware toetst client_id in de querystring ook).
import { NextRequest } from "next/server";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";
import { supabaseForClient } from "@/lib/demo/server-supabase";
import { dataFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { gekoppeldeKanalen } from "@/lib/kanaal-koppelen/klant";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const clientId = request.nextUrl.searchParams.get("client_id");
  if (!clientId) return Response.json({ error: "client_id parameter vereist" }, { status: 400 });
  const toegang = await vereisKlantToegangUitBody(request, "client:read", clientId);
  if (toegang) return toegang;
  const db = supabaseForClient(clientId);
  if (!db) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });
  try {
    return Response.json({ client_id: clientId, kanalen: await gekoppeldeKanalen(db, clientId) });
  } catch (e) {
    return (await dataFoutAntwoord(e)) ?? Response.json({ error: "Kanalen lezen mislukt" }, { status: 500 });
  }
}
