// De browserkant van zelf aanmelden (lib/tenancy/aanmelden.ts heeft de regels). Gedeeld door /login en
// /auth/bevestigd, zodat beide na een sessie hetzelfde doen: het eigen bureau laten inrichten en dan naar
// Instellingen (Google Ads koppelen) of naar de gevraagde pagina.

/** Waar een nieuw ingericht bureau landt: Instellingen, bij de kaart van Google Ads. */
export const NA_AANMELDEN = "/settings?welkom=1#google-ads";

/**
 * Na een geslaagde login of bevestiging. Richt het eigen bureau in als dat nodig is (de route beslist) en
 * geeft terug waarheen. Een fout bij het inrichten houdt het inloggen niet tegen: de gebruiker landt op
 * `standaard` en de volgende login probeert het opnieuw; de melding komt dan terug als `melding`.
 */
export async function naSessie(standaard: string, zelfAangemeld: boolean): Promise<{ naar: string; melding: string | null }> {
  // Alleen een account uit "Account aanmaken" (user_metadata.zelf_aangemeld) kan een bureau nodig hebben; een
  // uitgenodigde gebruiker gaat meteen door, zonder de route (vijf lezingen met de service-rol) te belasten.
  // De route beslist zelf ook; dit is alleen het overslaan van een overbodige aanroep.
  if (!zelfAangemeld) return { naar: standaard, melding: null };
  try {
    const res = await fetch("/api/aanmelden/bureau", { method: "POST", cache: "no-store" });
    const body = (await res.json().catch(() => null)) as { uitkomst?: string; error?: string } | null;
    if (res.ok && body?.uitkomst === "aangemaakt") return { naar: NA_AANMELDEN, melding: null };
    if (res.ok) return { naar: standaard, melding: null };
    return { naar: standaard, melding: typeof body?.error === "string" ? body.error : null };
  } catch {
    return { naar: standaard, melding: null };
  }
}

/** Alleen een pad binnen de eigen site als vervolg (geen open redirect via ?next=). */
export function veiligVervolg(next: string | null, standaard = "/vandaag"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return standaard;
  return next;
}
