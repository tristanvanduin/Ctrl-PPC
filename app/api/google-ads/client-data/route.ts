import { NextRequest } from "next/server";
import { isSeededDemo, seededDemoClientData } from "@/lib/demo/geoclone-demo-data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";
import { klantIdVanGoogleKlant } from "@/lib/auth/klanttoegang";
import { bouwGoogleClientData, leesGoogleDbRijen } from "@/lib/google-db/client-data-uit-db";
import { leesLandData } from "@/lib/google-db/landen-uit-db";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { logger } from "@/lib/logger";

/**
 * Alle dashboarddata van één Google Ads-account: maanden en weken per jaar, campagnes van dit en vorig jaar,
 * vertoningsaandeel, conversieacties, structuur, zoektermen, advertentiegroepen, producten, wijzigingen en landen.
 *
 * UIT DE DATABASE, nooit live (sinds 10 december 2026). Deze route las bij elke paginaweergave 17 Google-operaties
 * (23 met een conversieselectie) en maakte zo met paginaweergaven het dagquotum van het hele platform op; de
 * gebruiker zag daarna de ruwe 429. Nu leest hij de tabellen die de nachtsync vult (lib/google-db/client-data-uit-db.ts,
 * dezelfde vorm en dezelfde omzetting als de live route had). Een fout is een rustige zin voor de gebruiker; de
 * melding staat in de log (lib/google-db/rustige-fout.ts).
 *
 * Query params:
 *   customerId - Google Ads customer ID (no dashes)
 */
export async function GET(request: NextRequest) {
  const customerId = request.nextUrl.searchParams.get("customerId");
  // Ontbreekt de parameter, dan is dat een fout van de aanroeper (400), niet van de server.
  if (!customerId) return Response.json({ error: "customerId is verplicht" }, { status: 400 });
  // Het klantnummer IS een klant (gads-<nummer>), maar de middleware herkent het niet. Zonder
  // deze toets las iedereen met een login de cijfers van elk account.
  const geweigerd = await vereisKlantToegangUitBody(request, "client:read", klantIdVanGoogleKlant(customerId));
  if (geweigerd) return geweigerd;

  const sb = getSupabaseAdmin();
  if (!sb) return rustigFoutAntwoord("client-data", new Error("Supabase niet geconfigureerd"));

  // Demoklanten (GreenTech en de geo-clones): hun eigen bouwer op de geseede tabellen (seededDemoClientData).
  if (isSeededDemo(customerId)) {
    try {
      return Response.json(await seededDemoClientData(sb, customerId));
    } catch (error) {
      return rustigFoutAntwoord("client-data demo", error);
    }
  }

  try {
    const clientId = klantIdVanGoogleKlant(customerId);
    const { rijen, fouten } = await leesGoogleDbRijen(sb, clientId);
    // Een aanvulling (structuur, zoektermen, producten, ...) die niet te lezen was, maakt het scherm niet leeg:
    // die lijst blijft leeg en de reden staat in de log.
    if (fouten.length > 0) logger.warn(`[client-data] ${clientId}: aanvullingen niet gelezen: ${fouten.join("; ")}`);
    const antwoord = bouwGoogleClientData(customerId, rijen);
    const campagneNamen = [...new Set(rijen.campagneMaanden.map((c) => c.campaign_name))];
    const landen = await leesLandData(sb, customerId, campagneNamen);
    return Response.json({ ...antwoord, ...landen });
  } catch (error) {
    return rustigFoutAntwoord("client-data", error);
  }
}
