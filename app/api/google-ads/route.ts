// Google Ads-acties per verzoek. Sinds 8 december 2026 alleen nog met de koppeling van een BUREAU
// (docs/google-verificatie-aanvraag.md, blokkades 1 en 3; kop van lib/tenancy/credentials.ts):
//
//   customers   "Verbinding testen" op Instellingen: de accounts die de Google Ads-koppeling van het
//               EIGEN bureau ziet (connection:manage, bureau uit de sessie, nooit uit de query). Een live
//               lezing (1 operatie) onder het dagplafond van lib/sync/quotum.ts.
//   status      of het eigen bureau een bruikbare koppeling heeft (ingelogd). Geen Google-verzoek.
//
// Tot 10 december 2026 stonden hier ook account-monthly, account-weekly, campaigns en conversion-actions:
// live lezingen van één account zonder aanroeper in de app. Weggehaald: cijfers komen uit de database
// (lib/google-db/), en een ingang die het quotum kan opmaken zonder dat iemand hem gebruikt, hoort er niet.
//
// Geen terugval op het token of de MCC van het platform uit de omgeving.
import { NextRequest } from "next/server";
import { accountlijstVoorGebruiker } from "@/lib/tenancy/google-accountlijst";
import { requireCapability, requireUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const ACTIES = new Set(["status", "customers"]);

export async function GET(request: NextRequest) {
  const action = request.nextUrl.searchParams.get("action") ?? "";
  if (!ACTIES.has(action)) return Response.json({ error: "Unknown action" }, { status: 400 });

  if (action === "customers") {
    const user = await requireCapability("connection:manage");
    if (user instanceof Response) return user;
    const uit = await accountlijstVoorGebruiker(user, { supabase: getSupabaseAdmin() });
    return Response.json(uit.body, { status: uit.status });
  }

  const user = await requireUser();
  if (user instanceof Response) return user;
  const uit = await accountlijstVoorGebruiker(user, { supabase: getSupabaseAdmin(), alleenStatus: true });
  return Response.json(uit.body, { status: uit.status });
}
