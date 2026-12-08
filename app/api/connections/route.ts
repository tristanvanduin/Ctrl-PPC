/**
 * Returns connection status for all configured APIs.
 * Used by the settings page to show which integrations are active.
 *
 * Naast de env-var-check (voor Google alleen nog: staat de OAuth-client er) nu ook de echte OAuth-koppelingen per bureau
 * (agency_connections, via leesKoppelingen) — dit is de route die "zelf bepaalt wat hij
 * prijsgeeft" waar migratie 062 het over heeft: RLS laat de browser niets van deze tabel zien,
 * dus alles wat de settingspagina nodig heeft gaat via hier, met een service-role-client.
 */
import { getAuthUser } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { leesBureauToken, leesKoppelingen, PROVIDERS, type Koppeling, type Provider } from "@/lib/tenancy/koppelingen";
import { kanaalGeheimBruikbaar } from "@/lib/tenancy/kanaal-credentials";
import { googleProductGeconfigureerd } from "@/lib/tenancy/credentials";
import { providerAangeboden } from "@/lib/tenancy/oauth-providers";

/** De kanalen waarvan het geheim een JSON-payload kan zijn (kanaal-credentials.ts). */
const KANAAL_GEHEIM: ReadonlySet<Provider> = new Set<Provider>(["meta", "linkedin", "microsoft_ads"]);

export async function GET() {
  const googleAds = {
    // De OAuth-client van het product staat er (id en secret, witruimte telt als leeg): koppelen kan.
    // NIET "er is een verbinding": het token van het platform uit de omgeving leest de app sinds
    // 8 december 2026 niet meer (lib/tenancy/credentials.ts), dus dat telt hier ook niet mee, en
    // hasManagerId (de MCC uit de omgeving) is weg. De developer token telt niet mee.
    configured: googleProductGeconfigureerd(),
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

  // Welke koppelkaarten Instellingen toont (`aangeboden`) en waar Verbinden kan (`koppelbaar`).
  // GA4 en Search Console staan uit tot hun eigen Google-verificatie (GOOGLE_GA4_SC_KOPPELEN=aan,
  // lib/tenancy/oauth-providers.ts); een bestaande, niet ingetrokken koppeling blijft wel zichtbaar,
  // zodat hij te ontkoppelen is.
  const koppelbaar = Object.fromEntries(PROVIDERS.map((p) => [p, providerAangeboden(p)])) as Record<Provider, boolean>;
  const aangeboden = Object.fromEntries(PROVIDERS.map((p) => {
    const k = koppelingen[p];
    return [p, koppelbaar[p] || (k != null && k.status !== "ingetrokken")];
  })) as Record<Provider, boolean>;

  return Response.json({
    googleAds,
    metaAds,
    // Een OAuth-client is geen verbinding: alleen een echte, bruikbare koppeling (of het Meta-token,
    // dat zijn eigen terugval nog heeft) telt.
    anyConnected: metaAds.configured || Object.values(koppelingen).some((k) => k?.status === "actief" && !k.opnieuwKoppelen),
    koppelingen,
    aangeboden,
    koppelbaar,
  });
}
