// De bureauwissel bovenin (besluit eigenaar 10 december 2026: "Iemand kan lid zijn van meerdere bureaus en wisselt
// bovenin"). POST { agencyId }: alleen een bureau waar de ingelogde gebruiker lid van is (getAuthUser, uit de
// database), anders 403. Zet de cookie van het actieve bureau; daarna volgen rol en klanten dat bureau
// (lib/auth/scope.ts). Alleen een sessie nodig (SESSIE_ZONDER_ROL_API): ook een meekijker, die geen
// settings:write heeft, moet kunnen wisselen.

import { getAuthUser } from "@/lib/auth/server";
import { actiefBureauCookieOpties } from "@/lib/tenancy/actief-bureau";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const auth = await getAuthUser();
  if (!auth) return Response.json({ error: "Niet ingelogd" }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { agencyId?: unknown } | null;
  const agencyId = typeof body?.agencyId === "string" ? body.agencyId : "";
  if (!auth.lidmaatschappen.some((l) => l.agencyId === agencyId)) {
    return Response.json({ error: "Onvoldoende rechten" }, { status: 403 });
  }
  const res = Response.json({ ok: true });
  res.headers.append("Set-Cookie", actiefBureauCookieOpties(agencyId, new URL(request.url).protocol === "https:"));
  return res;
}
