// Een tijdelijke downloadlink voor een bestand van een klant (Bestanden: Bekijken en Download).
//
// De browser maakte die link eerder zelf (supabase.storage.createSignedUrl), met de anon-sleutel
// zonder sessie in de demo en afhankelijk van storage-policies daarbuiten, en zette de ruwe fout van
// Supabase in beeld ("Object not found"). Nu: de klanttoets op de RIJ in client_files (de klant staat in
// de rij; de middleware toetst daarnaast client_id uit de querystring), het pad uit die rij en nooit uit
// het verzoek, en een vaste zin bij elke fout (lib/data-access/open-melding.ts). De echte reden gaat naar
// de serverlog.
//
// Zelfde bron als de bestandenlijst: /api/data leest client_files met de service-rol (getSupabaseAdmin),
// ook voor de demo-klant, dus deze route ook.

import { NextRequest } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { vereisKlantToegangVoorRij } from "@/lib/auth/klanttoegang";
import { BESTAND_NIET_GEVONDEN, BESTAND_NIET_TE_OPENEN } from "@/lib/data-access/open-melding";
import { logger } from "@/lib/logger";

/** Ontbreekt het object in de opslag? Storage geeft dan status 400/404 met "Object not found". */
function objectOntbreekt(error: unknown): boolean {
  if (!error) return false;
  const e = error as { message?: unknown; status?: unknown; statusCode?: unknown };
  return String(e.statusCode ?? e.status ?? "") === "404" || /not[_ ]found/i.test(String(e.message ?? ""));
}

/** Hoe lang de link geldig is. Kort: hij wordt meteen geopend. */
const LINK_SECONDEN = 60;

export async function GET(request: NextRequest) {
  const clientId = request.nextUrl.searchParams.get("client_id");
  const fileId = request.nextUrl.searchParams.get("file_id");
  if (!clientId || !fileId) return Response.json({ error: "client_id en file_id zijn vereist" }, { status: 400 });

  const db = getSupabaseAdmin();
  if (!db) {
    logger.error("[client-files/link] geen service-rol geconfigureerd");
    return Response.json({ error: BESTAND_NIET_TE_OPENEN }, { status: 500 });
  }

  const geweigerd = await vereisKlantToegangVoorRij(request, "client:read", db, "client_files", fileId);
  if (geweigerd) return geweigerd;

  const { data: rij, error: leesFout } = await db
    .from("client_files")
    .select("storage_path")
    .eq("client_id", clientId)
    .eq("id", fileId)
    .maybeSingle();
  const pad = (rij as { storage_path?: unknown } | null)?.storage_path;
  if (leesFout || typeof pad !== "string" || !pad) {
    if (leesFout) logger.error(`[client-files/link] bestand ${fileId} lezen mislukt: ${leesFout.message}`);
    return leesFout
      ? Response.json({ error: BESTAND_NIET_TE_OPENEN }, { status: 500 })
      : Response.json({ error: BESTAND_NIET_GEVONDEN }, { status: 404 });
  }

  const { data, error } = await db.storage.from("client-files").createSignedUrl(pad, LINK_SECONDEN);
  if (error || !data?.signedUrl) {
    logger.error(`[client-files/link] link voor ${pad} mislukt: ${error?.message ?? "geen signedUrl"}`);
    // Ontbreekt het object in de opslag ("Object not found"), dan helpt opnieuw proberen niet: 404
    // met de zin "niet (meer) te vinden". Een andere fout is een storing (502).
    if (objectOntbreekt(error)) return Response.json({ error: BESTAND_NIET_GEVONDEN }, { status: 404 });
    return Response.json({ error: BESTAND_NIET_TE_OPENEN }, { status: 502 });
  }
  return Response.json({ url: data.signedUrl });
}
