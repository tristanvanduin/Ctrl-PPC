// Google Ads-acties per verzoek. Sinds 8 december 2026 alleen nog met de koppeling van een BUREAU
// (docs/google-verificatie-aanvraag.md, blokkades 1 en 3; kop van lib/tenancy/credentials.ts):
//
//   customers   "Verbinding testen" op Instellingen: de accounts die de Google Ads-koppeling van het
//               EIGEN bureau ziet (connection:manage, bureau uit de sessie, nooit uit de query).
//   status      of het eigen bureau een bruikbare koppeling heeft (ingelogd).
//   de rest     één account (customerId = klant gads-<nummer>), na het klantslot, met de koppeling
//               van het bureau van DIE klant.
//
// Geen terugval op het token of de MCC van het platform uit de omgeving.
import { NextRequest } from "next/server";
import {
  getAccountMetricsByMonth,
  getAccountMetricsByWeek,
  getCampaignMetricsByMonth,
  getConversionActions,
} from "@/lib/api/google-ads";
import { googleToegangAntwoord, googleToegangVoorKlant } from "@/lib/tenancy/credentials";
import { accountlijstVoorGebruiker } from "@/lib/tenancy/google-accountlijst";
import { googleLeesfout } from "@/lib/tenancy/google-leesfout";
import { requireCapability, requireUser, vereisKlantToegangUitBody } from "@/lib/auth/server";
import { klantIdVanGoogleKlant } from "@/lib/auth/klanttoegang";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

const ACTIES = new Set(["status", "customers", "account-monthly", "account-weekly", "campaigns", "conversion-actions"]);

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const action = searchParams.get("action") ?? "";
  if (!ACTIES.has(action)) return Response.json({ error: "Unknown action" }, { status: 400 });

  if (action === "customers") {
    const user = await requireCapability("connection:manage");
    if (user instanceof Response) return user;
    const uit = await accountlijstVoorGebruiker(user, { supabase: getSupabaseAdmin() });
    return Response.json(uit.body, { status: uit.status });
  }

  if (action === "status") {
    const user = await requireUser();
    if (user instanceof Response) return user;
    const uit = await accountlijstVoorGebruiker(user, { supabase: getSupabaseAdmin(), alleenStatus: true });
    return Response.json(uit.body, { status: uit.status });
  }

  const customerId = searchParams.get("customerId") || "";
  const startDate = searchParams.get("startDate") || "";
  const endDate = searchParams.get("endDate") || "";
  if (!customerId) return Response.json({ error: "customerId is verplicht" }, { status: 400 });

  // Het klantnummer is een klant (gads-<nummer>) die de middleware niet herkent.
  const geweigerd = await vereisKlantToegangUitBody(request, "client:read", klantIdVanGoogleKlant(customerId));
  if (geweigerd) return geweigerd;

  const sb = getSupabaseAdmin();
  if (!sb) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });
  const toegang = await googleToegangVoorKlant(sb, klantIdVanGoogleKlant(customerId));
  if (!toegang.ok) return googleToegangAntwoord(toegang);
  const credentials = toegang.credentials;

  try {
    switch (action) {
      case "account-monthly":
        return Response.json({ data: await getAccountMetricsByMonth(credentials, customerId, startDate, endDate) });
      case "account-weekly":
        return Response.json({ data: await getAccountMetricsByWeek(credentials, customerId, startDate, endDate) });
      case "campaigns":
        return Response.json({ data: await getCampaignMetricsByMonth(credentials, customerId, startDate, endDate) });
      default:
        return Response.json({ data: await getConversionActions(credentials, customerId) });
    }
  } catch (error) {
    // Een dood bureautoken (invalid_grant): de koppeling op 'verlopen' en de vaste 409, niet de ruwe tekst.
    const kapot = await googleLeesfout(sb, toegang, error);
    if (kapot) return Response.json(kapot.body, { status: kapot.status });
    const message = error instanceof Error ? error.message : "Unknown error";
    return Response.json({ error: message, connected: false }, { status: 500 });
  }
}
