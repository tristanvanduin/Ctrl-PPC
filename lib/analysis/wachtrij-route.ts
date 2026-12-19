// De wachtrijmodus om een analyse-route (weekly, biweekly, monthly, cross-channel-synthesis). Alleen als het verzoek
// het CRON_SECRET draagt EN `wachtrij: true` en `automatisch: true` in de body staan (de werker van de wachtrij,
// lib/scheduler/wachtrij-werker.ts); anders roept hij de handler gewoon aan en verandert er niets, ook niet voor de knop.
//
// In de modus:
//   - draait de handler binnen de wachtrijmodus (lib/analysis/wachtrij-modus.ts: 429 wacht op hetzelfde model, geen
//     terugval op overbelasting);
//   - start vervolgNaRespons niets: de synthese en de portfolio zijn rijen in de wachtrij (onder het plafond), niet
//     langer een after() die erbuiten valt;
//   - krijgt een JSON-antwoord `meting` erbij (terugvallen, gewacht, aanroepen, herstelrondes): de werker bewaart die
//     bij de rij, en scripts/check-analyse-belasting.mjs vergelijkt er de nachten mee.
//
// BUITEN de modus (de knop, het oude cronpad) één ding erbij (review 19 december 2026): loopt er voor deze klant een rij
// van de wachtrij (analyse_wachtrij, status loopt), dan 409 `draait_al` zonder iets te starten. Anders draaiden de knop en
// de wachtrij dezelfde klant tegelijk: dubbele kosten en twee schrijvers op dezelfde analysis_date. Omgekeerd slaat
// claim_analyse een klant over met een lopende run buiten de wachtrij. Zonder migratie 145 (of bij een leesfout) gaat de
// knop gewoon door: hij is de handmatige ingang en mag niet aan de wachtrij hangen.

import { after } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { actieveWachtrijModus, metingVan, metWachtrijModus, nieuweWachtrijModus } from "./wachtrij-modus";

interface VerzoekLike {
  headers: { get(naam: string): string | null };
  clone(): { json(): Promise<unknown> };
}

/** Is dit een verzoek van de werker van de wachtrij? */
export async function isWachtrijVerzoek(request: VerzoekLike, cronSecret: string | undefined = process.env.CRON_SECRET): Promise<boolean> {
  if (!cronSecret || request.headers.get("authorization") !== `Bearer ${cronSecret}`) return false;
  try {
    const body = (await request.clone().json()) as Record<string, unknown> | null;
    return !!body && body.wachtrij === true && body.automatisch === true;
  } catch {
    return false;
  }
}

/** Loopt er voor deze klant een rij in de wachtrij? Zonder 145, zonder client_id of bij een leesfout: false. */
export async function draaitInWachtrij(clientId: string | null): Promise<boolean> {
  if (!clientId) return false;
  const sb = getSupabaseAdmin();
  if (!sb) return false;
  const { data, error } = await sb.from("analyse_wachtrij").select("id").eq("client_id", clientId).eq("status", "loopt").limit(1);
  return !error && Array.isArray(data) && data.length > 0;
}

async function clientIdUit(request: VerzoekLike): Promise<string | null> {
  try {
    const body = (await request.clone().json()) as Record<string, unknown> | null;
    return body && typeof body.client_id === "string" ? body.client_id : null;
  } catch {
    return null;
  }
}

/** Draait de handler, in de wachtrijmodus als het verzoek van de werker komt (zie de kop). */
export async function metWachtrijModusVoorVerzoek(
  request: VerzoekLike,
  handler: () => Promise<Response>,
  opties: { draaitAl?: (clientId: string | null) => Promise<boolean> } = {},
): Promise<Response> {
  if (!(await isWachtrijVerzoek(request))) {
    if (await (opties.draaitAl ?? draaitInWachtrij)(await clientIdUit(request))) {
      return Response.json({
        error: "Deze klant draait nu een analyse in de automatische wachtrij. Probeer het over een paar minuten opnieuw.",
        code: "draait_al",
      }, { status: 409 });
    }
    return handler();
  }
  const modus = nieuweWachtrijModus();
  const res = await metWachtrijModus(modus, handler);
  const meting = metingVan(modus);
  try {
    const body = (await res.clone().json()) as unknown;
    if (!body || typeof body !== "object" || Array.isArray(body)) return res;
    const b = body as Record<string, unknown>;
    const gate = b.qualityGate as { passed?: unknown } | undefined;
    const headers = new Headers(res.headers);
    headers.delete("content-length");
    return Response.json({ ...b, meting: { ...meting, poort: typeof gate?.passed === "boolean" ? gate.passed : null } }, { status: res.status, headers });
  } catch {
    return res;
  }
}

/** after(), behalve in de wachtrijmodus: dan is de vervolgstap een rij in de wachtrij. */
export function vervolgNaRespons(f: () => Promise<void>): void {
  if (actieveWachtrijModus()) return;
  after(f);
}
