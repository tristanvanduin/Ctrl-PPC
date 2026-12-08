import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/analysis/helpers";
import { syncMerchantProductSnapshots, merchantScopeOntbreekt, MERCHANT_GEEN_SCOPE_MELDING } from "@/lib/api/merchant-products";
import { googleToegangAntwoord, googleToegangVoorKlant } from "@/lib/tenancy/credentials";
import { vereisKlantToegangUitBody } from "@/lib/auth/server";

export const maxDuration = 300;


export async function POST(request: NextRequest) {
  const supabase = getSupabase();
  if (!supabase) return Response.json({ error: "Supabase niet geconfigureerd" }, { status: 500 });

  let clientId: string;
  try {
    const body = await request.json();
    clientId = body.client_id;
    if (!clientId) throw new Error("missing");
  } catch {
    return Response.json({ error: "Verwacht: { client_id }" }, { status: 400 });
  }
  // Zelfde slot als de andere sync-routes: de klant komt uit de body, die ziet de middleware niet.
  const geweigerd = await vereisKlantToegangUitBody(request, "sync:run", clientId);
  if (geweigerd) return geweigerd;

  // De koppeling van het bureau van deze klant, nooit het platformtoken (lib/tenancy/credentials.ts).
  // Een handmatige sync zonder koppeling zegt dat (409), in plaats van stil de cache terug te geven.
  const toegang = await googleToegangVoorKlant(supabase, clientId);
  if (!toegang.ok) return googleToegangAntwoord(toegang);
  // De Google Ads-koppeling dekt Merchant niet (alleen de scope adwords): zeggen, niet proberen.
  // Zie MERCHANT_SCOPE in lib/api/merchant-products.ts; een eigen scope vraagt een eigen verificatie.
  if (merchantScopeOntbreekt(toegang.credentials)) {
    return Response.json({ error: MERCHANT_GEEN_SCOPE_MELDING, connected: false, toestand: "geen_merchant_scope" }, { status: 409 });
  }
  const credentials = toegang.credentials;

  const result = await syncMerchantProductSnapshots({
    supabase,
    clientId,
    credentials,
    forceRefresh: true,
  });

  return Response.json({
    clientId,
    tracker: result.tracker,
    message: result.message,
    productCount: result.products.length,
  });
}
