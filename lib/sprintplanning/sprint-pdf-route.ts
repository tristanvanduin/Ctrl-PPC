// De kern van GET /api/sprintplanning/pdf, met zijn afhankelijkheden als parameter zodat de test de
// volgorde kan toetsen zonder database of sessie (lib/sprintplanning/__sprint_pdf_test.ts). De route
// zelf (app/api/sprintplanning/pdf/route.ts) geeft alleen de echte afhankelijkheden mee; Next staat in
// een route.ts geen andere exports toe dan de handlers.
//
// ── WIE MAG WAT ──────────────────────────────────────────────────────────────
//
// Recht: client:read, hetzelfde als de middleware voor een GET op dit pad eist (capabilityForApi) en
// hetzelfde als waarmee het tabblad Sprint de rijen leest (/api/data/sprint_items en
// /api/data/sprint_hypotheses). Een meekijker (viewer) ziet het tabblad Sprint en alle taken erop; de
// PDF geeft hem dus niets wat hij niet al ziet. De toets staat VOOR elke lezing: een geweigerd
// verzoek leest niets en schrijft niets.
//
// De namen van personen (toewijzing 'persoon') komen alleen in de PDF voor wie ze op het scherm ook
// krijgt: de teamlijst (/api/team) eist sprint:write en toont alleen collega's binnen de eigen
// bureaus (zichtbaarInLijst), en geen gedeactiveerde accounts (banned_until, zelfde regel als
// /api/team). Een meekijker ziet op het scherm de kant ("Intern"), en in de PDF ook; een
// toegewezen collega die gedeactiveerd is, staat op het scherm als de kant, en in de PDF ook.
//
// ── OPSLAAN ─────────────────────────────────────────────────────────────────
//
// Zoals de andere PDF-routes (klantrapport, Second Opinion, analyse): de PDF gaat ook in Bestanden,
// map "Sprintplanning" (client-files/<klant>/Sprintplanning/...). Mislukt de upload, dan komt er
// geen rij in client_files die naar niets wijst, en krijgt de gebruiker de PDF toch. Mislukt de rij
// in client_files, dan gaat het bestand weer uit de opslag (anders een bestand zonder rij dat
// niemand ziet) en staat de fout in de log; de gebruiker krijgt de PDF ook dan.

import type { SupabaseClient } from "@supabase/supabase-js";
import { can } from "@/lib/auth/roles";
import type { AuthUser } from "@/lib/auth/server";
import { zichtbaarInLijst } from "@/lib/auth/bureaugrens";
import { weergavenaam } from "@/lib/auth/weergavenaam";
import { normalizeSoort } from "@/lib/branding/brand";
import type { RapportMerk } from "@/lib/client-reports/rapport-merk";
import { isInsightChannel } from "@/lib/insights/channel-of";
import { klantVanId } from "@/lib/tenancy/klanten";
import { logger } from "@/lib/logger";
import {
  huidigeSprintWeek, isSprintFilter, sprintPdfBestandsnaam, sprintPdfOpbouw,
  type SprintPdfHypothese, type SprintPdfItem,
} from "./sprint-pdf-opbouw";
import type { SprintPdfProps } from "./sprint-pdf-renderer";

export const SPRINT_PDF_MAP = "Sprintplanning";

const ITEM_KOLOMMEN = "id, hypothesis_id, week_number, task, status, owner, owner_soort, owner_naam, owner_user_id, metrics, review_timeframe";
const HYPOTHESE_KOLOMMEN = "id, hypothesis, ice_total, source, expected_result";

export interface SprintPdfDeps {
  db: SupabaseClient | null;
  /** De klanttoets (recht en scope); null = door. */
  toegang: (clientId: string) => Promise<Response | null>;
  /** De ingelogde gebruiker, of null (geen sessie, of de controle staat lokaal uit). */
  gebruiker: () => Promise<AuthUser | null>;
  merk: (db: SupabaseClient, clientId: string) => Promise<RapportMerk>;
  /** Het merklogo als data-URI, als dat bestand er is. */
  merkLogo: () => string | undefined;
  render: (p: SprintPdfProps) => Promise<Buffer>;
  vandaag: () => string;
  nu?: () => Date;
}

/** Namen van de toegewezen personen, alleen voor wie ze op het scherm ook ziet (zie de kop). */
export async function personenVoorSprintPdf(
  db: SupabaseClient,
  gebruiker: AuthUser | null,
  items: readonly SprintPdfItem[],
): Promise<Map<string, string>> {
  const uit = new Map<string, string>();
  if (!gebruiker || !can(gebruiker.role, "sprint:write")) return uit;
  const ids = [...new Set(items
    .filter((i) => normalizeSoort(i.owner_soort) === "persoon" && i.owner_user_id)
    .map((i) => i.owner_user_id as string))];
  if (ids.length === 0) return uit;
  const filter = await zichtbaarInLijst(db, gebruiker);
  if (filter.error !== null) {
    logger.warn("[sprintplanning/pdf] bureaugrens niet te lezen, geen namen", { fout: filter.error });
    return uit;
  }
  // Naast elkaar: één netwerkronde in plaats van één per persoon.
  const gevonden = await Promise.all(ids.filter((i) => filter.toon(i)).map(async (id) => {
    try {
      const { data, error } = await db.auth.admin.getUserById(id);
      if (error || !data?.user) return null;
      // Gedeactiveerd: de teamlijst (/api/team) laat hem weg, dus toont het scherm de kant.
      if ((data.user as { banned_until?: string | null }).banned_until) return null;
      return [id, weergavenaam(data.user)] as const;
    } catch { return null; /* zonder naam: de kant, zoals op het scherm bij een mislukte teamlijst */ }
  }));
  for (const paar of gevonden) if (paar) uit.set(paar[0], paar[1]);
  return uit;
}

export async function sprintPdfAntwoord(params: URLSearchParams, deps: SprintPdfDeps): Promise<Response> {
  const clientId = params.get("client_id");
  if (!clientId) return Response.json({ error: "client_id parameter vereist" }, { status: 400 });

  // Eerst de toets, dan pas lezen.
  const geweigerd = await deps.toegang(clientId);
  if (geweigerd) return geweigerd;

  const filterParam = params.get("filter") ?? "all";
  if (!isSprintFilter(filterParam)) return Response.json({ error: "filter moet active, done of all zijn" }, { status: 400 });
  const kanaalParam = params.get("kanaal");
  if (kanaalParam && !isInsightChannel(kanaalParam)) return Response.json({ error: "onbekend kanaal" }, { status: 400 });

  const db = deps.db;
  if (!db) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  const [itemsRes, hypRes] = await Promise.all([
    db.from("sprint_items").select(ITEM_KOLOMMEN).eq("client_id", clientId).order("week_number", { ascending: true }),
    // Zelfde selectie als het scherm: alleen geaccepteerde en afgeronde hypothesen.
    db.from("sprint_hypotheses").select(HYPOTHESE_KOLOMMEN).eq("client_id", clientId).in("status", ["accepted", "completed"]),
  ]);
  if (itemsRes.error || hypRes.error) {
    logger.error("[sprintplanning/pdf] lezen mislukt", { clientId, fout: itemsRes.error?.message ?? hypRes.error?.message });
    return Response.json({ error: "De sprintplanning is nu niet te lezen. Probeer het over een minuut opnieuw." }, { status: 503 });
  }
  const items = (itemsRes.data ?? []) as SprintPdfItem[];
  const hypothesen = (hypRes.data ?? []) as SprintPdfHypothese[];

  const nu = deps.nu ? deps.nu() : new Date();
  const huidigeWeek = huidigeSprintWeek(nu);
  const datum = deps.vandaag();

  try {
    const [personen, merk, klant] = await Promise.all([
      deps.gebruiker().then((g) => personenVoorSprintPdf(db, g, items)),
      deps.merk(db, clientId),
      klantVanId(db, clientId),
    ]);
    const klantNaam = klant?.naam?.trim() || params.get("client_name")?.trim() || "Klant";

    let klantLogoUrl: string | undefined;
    try {
      const { data } = await db.storage.from("client-files").createSignedUrl(`${clientId}/logo.png`, 300);
      if (data?.signedUrl) klantLogoUrl = data.signedUrl;
    } catch { /* geen klantlogo */ }

    const opbouw = sprintPdfOpbouw(items, hypothesen, {
      filter: filterParam,
      kanaal: kanaalParam && isInsightChannel(kanaalParam) ? kanaalParam : null,
      huidigeWeek,
      personen,
    });
    const pdf = await deps.render({
      klantNaam, datum, huidigeWeek, opbouw,
      logoUrl: merk.bureauLogoUrl ?? deps.merkLogo(),
      klantLogoUrl,
    });

    const bestandsnaam = sprintPdfBestandsnaam(klantNaam, datum);
    const pad = `${clientId}/${SPRINT_PDF_MAP}/${Date.now()}-${bestandsnaam}`;
    const { error: uploadFout } = await db.storage.from("client-files").upload(pad, pdf, { contentType: "application/pdf", upsert: true });
    if (uploadFout) {
      logger.error("[sprintplanning/pdf] upload mislukt, geen rij in client_files", { clientId, fout: uploadFout.message });
    } else {
      const { data: map } = await db.from("client_folders").select("id").eq("client_id", clientId).eq("name", SPRINT_PDF_MAP).maybeSingle();
      if (!map) {
        const { error: mapFout } = await db.from("client_folders").insert({ client_id: clientId, name: SPRINT_PDF_MAP });
        if (mapFout) logger.error("[sprintplanning/pdf] map niet aangemaakt", { clientId, fout: mapFout.message });
      }
      const { error: rijFout } = await db.from("client_files").insert({
        client_id: clientId,
        folder: SPRINT_PDF_MAP,
        file_name: bestandsnaam,
        file_size: pdf.length,
        content_type: "application/pdf",
        storage_path: pad,
      });
      if (rijFout) {
        logger.error("[sprintplanning/pdf] rij in client_files mislukt, bestand weer verwijderd", { clientId, fout: rijFout.message });
        try {
          const { error: weg } = await db.storage.from("client-files").remove([pad]);
          if (weg) logger.error("[sprintplanning/pdf] verwijderen na mislukte rij mislukt", { clientId, pad, fout: weg.message });
        } catch (e) {
          logger.error("[sprintplanning/pdf] verwijderen na mislukte rij mislukt", { clientId, pad, fout: e instanceof Error ? e.message : String(e) });
        }
      }
    }

    return new Response(new Uint8Array(pdf), {
      headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${bestandsnaam}"` },
    });
  } catch (e) {
    logger.error("[sprintplanning/pdf] mislukt", { clientId, fout: e instanceof Error ? e.message : String(e) });
    return Response.json({ error: "De PDF kon niet worden gemaakt. Probeer het opnieuw." }, { status: 500 });
  }
}
