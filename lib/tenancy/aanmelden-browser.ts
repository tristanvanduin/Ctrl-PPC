// De browserkant van aanmelden en aansluiten (lib/tenancy/aansluiten.ts en aanmelden.ts hebben de regels). Gedeeld
// door /login, /auth/bevestigd en /auth/welkom, zodat ze na een sessie hetzelfde doen: de server laten beslissen
// wat dit account nodig heeft, en dan door naar de plek die daarbij hoort.

/** Waar een nieuw ingericht bureau landt: Instellingen, bij de kaart van Google Ads. */
export const NA_AANMELDEN = "/settings?welkom=1#google-ads";
/** Het scherm met de vragen na het bevestigen: "Hoor je bij <bureau>?" en "Hoe heet je bureau?". */
export const WELKOM = "/auth/welkom";
/** De open uitnodigingen van een bestaand account (of het token uit de link). */
export const UITNODIGINGEN = "/auth/uitnodiging";

export type AanmeldAntwoord = {
  uitkomst?: string;
  error?: string;
  bureau?: string;
  voorstel?: string;
  openUitnodigingen?: number;
};

/** Waarheen bij een antwoord van POST /api/aanmelden/bureau. */
export function bestemmingVoor(body: AanmeldAntwoord | null, standaard: string): string {
  switch (body?.uitkomst) {
    case "aangemaakt": return NA_AANMELDEN;
    case "lid_via_uitnodiging": return "/vandaag";
    case "keuze_domein":
    case "naam_nodig":
    case "wacht_op_bureau": return WELKOM;
    // Open uitnodigingen: naar de lijst, tenzij het vervolg al de uitnodigingspagina is (met het token uit de link).
    case "niet_nodig": return (body.openUitnodigingen ?? 0) > 0 && !standaard.startsWith(UITNODIGINGEN) ? UITNODIGINGEN : standaard;
    default: return standaard;
  }
}

/** De aanroep zelf, met wat het scherm "Hoe heet je bureau?" of "Nee, nieuw bureau" meestuurt. */
export async function vraagAanmelding(body: { bureaunaam?: string; nieuwBureau?: boolean } = {}): Promise<{ ok: boolean; body: AanmeldAntwoord | null }> {
  try {
    const res = await fetch("/api/aanmelden/bureau", {
      method: "POST", cache: "no-store", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    return { ok: res.ok, body: (await res.json().catch(() => null)) as AanmeldAntwoord | null };
  } catch {
    return { ok: false, body: null };
  }
}

/**
 * Na een geslaagde login of bevestiging. Voor ELK account: de route beslist (een uitnodiging aannemen, een vraag
 * stellen, het eigen bureau inrichten, of niets) en zegt of er uitnodigingen openstaan. Een fout houdt het
 * inloggen niet tegen: de gebruiker landt op `standaard` en de volgende login probeert het opnieuw; de melding
 * komt dan terug als `melding`.
 */
export async function naSessie(standaard: string): Promise<{ naar: string; melding: string | null }> {
  const { ok, body } = await vraagAanmelding();
  if (ok) return { naar: bestemmingVoor(body, standaard), melding: null };
  return { naar: standaard, melding: typeof body?.error === "string" ? body.error : null };
}

/** Alleen een pad binnen de eigen site als vervolg (geen open redirect via ?next=). */
export function veiligVervolg(next: string | null, standaard = "/vandaag"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return standaard;
  return next;
}
