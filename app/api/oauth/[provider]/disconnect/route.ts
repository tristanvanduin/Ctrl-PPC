// Trekt een platformkoppeling in: het geheim uit de vault, de rij op 'ingetrokken', en bij Google
// ook het token bij Google zelf (oauth2.googleapis.com/revoke). Zie ontkoppelEnTrekIn
// (lib/tenancy/koppelingen.ts) voor de volgorde en waarom de rij blijft staan.
//
// Geen vlag: ook een uitgeschakelde provider (GA4, Search Console) moet altijd te ontkoppelen zijn.
import type { NextRequest } from "next/server";
import { requireCapability } from "@/lib/auth/server";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { OAUTH_PROVIDERS } from "@/lib/tenancy/oauth-providers";
import { ontkoppelEnTrekIn, type Provider } from "@/lib/tenancy/koppelingen";
import { rustigFoutAntwoord } from "@/lib/google-db/rustige-fout-server";

export const dynamic = "force-dynamic";

function isProvider(v: string): v is Provider {
  return Object.prototype.hasOwnProperty.call(OAUTH_PROVIDERS, v);
}

const MYACCOUNT = "myaccount.google.com/permissions";

export async function POST(_req: NextRequest, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  if (!isProvider(provider)) return Response.json({ error: "Onbekende provider" }, { status: 404 });

  const user = await requireCapability("connection:manage");
  if (user instanceof Response) return user;
  if (user.agencyIds.length === 0) {
    return Response.json({ error: "Geen bureau aan deze gebruiker gekoppeld" }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) return Response.json({ error: "Database niet geconfigureerd" }, { status: 500 });

  const agencyId = user.agencyIds[0];
  const result = await ontkoppelEnTrekIn(supabase, agencyId, provider);
  if (result.revoke === "mislukt") {
    // Nooit het token: alleen bureau, provider en de reden van Google.
    console.warn(`[oauth-disconnect] revoke bij Google mislukt voor bureau ${agencyId}, ${provider}: ${result.revokeFout}`);
  }
  if (!result.ok) {
    const bijGoogle = result.revoke === "ingetrokken" || result.revoke === "al_ongeldig"
      ? " Het token is wel uit de kluis gewist en bij Google ingetrokken."
      : result.revoke === "niet_geprobeerd" ? "" : " Het token is wel uit de kluis gewist.";
    // result.fout is ruwe kluis- of databasetekst (lib/tenancy/koppelingen.ts): naar de log, niet naar het scherm.
    return rustigFoutAntwoord(`api/oauth/${provider}/disconnect`, result.fout ?? "Ontkoppelen mislukt", 500, {
      isPlatform: user.isPlatform, zin: `Ontkoppelen is niet gelukt. Probeer het over een paar minuten opnieuw.${bijGoogle}`, extra: { revoke: result.revoke },
    });
  }

  if (result.revoke === "mislukt") {
    return Response.json({
      ok: true, revoke: result.revoke,
      waarschuwing: `Ontkoppeld: het token is uit Ctrl PPC verwijderd. Het intrekken bij Google is niet bevestigd. Verwijder Ctrl PPC zo nodig zelf bij ${MYACCOUNT}.`,
    });
  }
  if (result.revoke === "overgeslagen") {
    const label = (ps: readonly Provider[] | undefined) => (ps ?? []).map((p) => OAUTH_PROVIDERS[p].label).join(" en ");
    const namen = label(result.andereGoogleKoppelingen);
    const onleesbaar = label(result.onleesbareGoogleKoppelingen);
    const waarom = [
      namen ? `dit bureau ook ${namen} gekoppeld heeft` : "",
      onleesbaar ? `de koppeling ${onleesbaar} nu niet te lezen was` : "",
    ].filter(Boolean).join(", en ");
    return Response.json({
      ok: true, revoke: result.revoke,
      waarschuwing: `Ontkoppeld: het token is uit Ctrl PPC verwijderd. De toestemming bij Google is niet ingetrokken, omdat ${waarom}: Google trekt per Google-account de hele toestemming in, en dan zou die koppeling ook stoppen. Ontkoppel die eerst, of verwijder Ctrl PPC zelf bij ${MYACCOUNT}.`,
    });
  }
  return Response.json({ ok: true, revoke: result.revoke });
}
