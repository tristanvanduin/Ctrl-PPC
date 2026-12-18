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

import { after } from "next/server";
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

/** Draait de handler, in de wachtrijmodus als het verzoek van de werker komt (zie de kop). */
export async function metWachtrijModusVoorVerzoek(request: VerzoekLike, handler: () => Promise<Response>): Promise<Response> {
  if (!(await isWachtrijVerzoek(request))) return handler();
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
