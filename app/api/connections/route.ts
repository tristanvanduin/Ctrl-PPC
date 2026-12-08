/**
 * Returns connection status for all configured APIs.
 * Used by the settings page to show which integrations are active.
 *
 * Naast de env-var-check (het legacy-pad) nu ook de echte OAuth-koppelingen per bureau
 * (agency_connections, via leesKoppelingen) — dit is de route die "zelf bepaalt wat hij
 * prijsgeeft" waar migratie 062 het over heeft: RLS laat de browser niets van deze tabel zien,
 * dus alles wat de settingspagina nodig heeft gaat via hier, met een service-role-client.
 */
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesBureauToken, leesKoppelingen, PROVIDERS, type Koppeling, type Provider } from "@/lib/tenancy/koppelingen";
import { kanaalGeheimBruikbaar } from "@/lib/tenancy/kanaal-credentials";
import { credentialsUitOmgeving } from "@/lib/tenancy/credentials";

/** De kanalen waarvan het geheim een JSON-payload kan zijn (kanaal-credentials.ts). */
const KANAAL_GEHEIM: ReadonlySet<Provider> = new Set<Provider>(["meta", "linkedin", "microsoft_ads"]);

export async function GET() {
  const googleAds = {
    // Dezelfde regel als de credentials-laag, zodat "geconfigureerd" hier en "Not configured" bij
    // het testen niet uit elkaar lopen (id of secret van alleen witruimte telt als leeg). De
    // developer token telt niet mee: door Google uitgefaseerd (docs/platformtoegang.md).
    configured: credentialsUitOmgeving() !== null,
    hasManagerId: !!process.env.GOOGLE_ADS_MANAGER_CUSTOMER_ID,
  };

  const metaAds = {
    configured: !!process.env.META_ADS_ACCESS_TOKEN,
    hasAppCredentials: !!(process.env.META_ADS_APP_ID && process.env.META_ADS_APP_SECRET),
  };

  // opnieuwKoppelen: dezelfde regel als de syncs (leesBureauToken, R19). Een rij op 'actief' zonder
  // bruikbaar token in de kluis is kapot; zonder deze vlag toonde de kaart hem groen "Verbonden".
  const koppelingen: Partial<Record<Provider, (Koppeling & { opnieuwKoppelen: boolean }) | null>> = {};
  const user = await getAuthUser();
  if (user && user.agencyIds.length > 0) {
    const supabase = getSupabaseAdmin();
    if (supabase) {
      const rijen = await leesKoppelingen(supabase, user.agencyIds[0]);
      for (const provider of PROVIDERS) {
        const k = rijen.find((r) => r.provider === provider) ?? null;
        const token = await leesBureauToken(supabase, k, KANAAL_GEHEIM.has(provider) ? kanaalGeheimBruikbaar : undefined);
        koppelingen[provider] = k ? { ...k, opnieuwKoppelen: token.toestand === "kapot" } : null;
      }
    }
  }

  return Response.json({
    googleAds,
    metaAds,
    anyConnected: googleAds.configured || metaAds.configured || Object.values(koppelingen).some((k) => k?.status === "actief" && !k.opnieuwKoppelen),
    koppelingen,
  });
}
