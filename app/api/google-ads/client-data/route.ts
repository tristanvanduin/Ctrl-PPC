import { NextRequest } from "next/server";
import { isSeededDemo, seededDemoClientData } from "@/lib/demo/geoclone-demo-data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";
import { externAccountId } from "@/lib/tenancy/klanten";
import { bouwGoogleClientData, leesGoogleDbRijen } from "@/lib/google-db/client-data-uit-db";
import { leesLandData } from "@/lib/google-db/landen-uit-db";
import { leesWaardeSignaal } from "@/lib/google-db/waarde-signaal";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";
import { RUSTIGE_MELDING } from "@/lib/google-db/rustige-fout";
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
 *   client_id - het klant-id (accounts.client_id). Tot 11 december 2026 was dit customerId, het Google-klantnummer,
 *               en leidde de route het klant-id daaruit af (gads-<nummer>). Sinds de gedeelde accounts kan één
 *               nummer bij twee bureaus een eigen klant zijn (docs/gedeelde-accounts.md): het klant-id kiest de
 *               klant, het klantnummer komt uit accounts.external_id van DIE klant.
 *   alleen    - "waarde": alleen { waardeSignaal } (zie hieronder).
 */
export async function GET(request: NextRequest) {
  const clientId = request.nextUrl.searchParams.get("client_id");
  // Ontbreekt de parameter, dan is dat een fout van de aanroeper (400), niet van de server.
  if (!clientId) return Response.json({ error: "client_id is verplicht" }, { status: 400 });
  // De middleware toetst client_id in de querystring al; de zaadlaag (lib/overzicht/zaad-server.ts) roept deze
  // handler rechtstreeks aan, dus ook hier.
  const geweigerd = await vereisKlantToegangUitBody(request, "client:read", clientId);
  if (geweigerd) return geweigerd;

  const sb = getSupabaseAdmin();
  if (!sb) return rustigFoutAntwoord("client-data", new Error("Supabase niet geconfigureerd"), 500, { zin: RUSTIGE_MELDING });

  // ?alleen=waarde: alleen het oordeel of de conversiewaarde betekenisvol is (lib/indeling/waarde-betekenisvol.ts).
  // Apart en op verzoek, niet bij elke aanroep: het telt alleen bij een leadklant met omzet (de hook vraagt het dan,
  // lib/indeling/use-indeling.ts), en het leest tot twaalf maanden conversieacties (review 12 december 2026: elke
  // paginaweergave van elke klant las die rijen anders mee). Gooit nooit; niet te lezen is null (dan geen ROAS).
  if (request.nextUrl.searchParams.get("alleen") === "waarde") {
    return Response.json({ waardeSignaal: await leesWaardeSignaal(sb, clientId) });
  }

  // Demoklanten (GreenTech en de geo-clones): hun eigen bouwer op de geseede tabellen (seededDemoClientData).
  if (isSeededDemo(clientId)) {
    try {
      return Response.json(await seededDemoClientData(sb, clientId));
    } catch (error) {
      return rustigFoutAntwoord("client-data demo", error, 500, { zin: RUSTIGE_MELDING });
    }
  }

  try {
    // Het Google-klantnummer van DEZE klant; leeg als de klant (nog) geen account heeft. De cijfers zelf staan
    // onder client_id, dus een klant zonder nummer krijgt gewoon zijn (lege) reeksen.
    const customerId = (await externAccountId(sb, clientId)) ?? "";
    const { rijen, fouten } = await leesGoogleDbRijen(sb, clientId);
    // Een aanvulling (structuur, zoektermen, producten, ...) die niet te lezen was, maakt het scherm niet leeg:
    // die lijst blijft leeg en de reden staat in de log.
    if (fouten.length > 0) logger.warn(`[client-data] ${clientId}: aanvullingen niet gelezen: ${fouten.join("; ")}`);
    const antwoord = bouwGoogleClientData(customerId, rijen);
    const campagneNamen = [...new Set(rijen.campagneMaanden.map((c) => c.campaign_name))];
    const landen = await leesLandData(sb, clientId, campagneNamen);
    return Response.json({ ...antwoord, ...landen });
  } catch (error) {
    return rustigFoutAntwoord("client-data", error, 500, { zin: RUSTIGE_MELDING });
  }
}
