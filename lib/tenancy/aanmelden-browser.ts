// De browserkant van aanmelden en aansluiten (lib/tenancy/aansluiten.ts en aanmelden.ts hebben de regels). Gedeeld
// door /login, /auth/bevestigd en /auth/welkom, zodat ze na een sessie hetzelfde doen: de server laten beslissen
// wat dit account nodig heeft, en dan door naar de plek die daarbij hoort.
//
// Open uitnodigingen (besluit eigenaar 11 december 2026: "Als je inlogt een popup met de uitnodiging om te
// accepteren"): wie al een bureau heeft ("niet_nodig"), landt gewoon in de app; het vervolg krijgt het merkteken
// ?uitnodigingen=1 en de popup (components/layout/uitnodiging-popup.tsx) leest daarop GET /api/uitnodiging. Wie nog
// GEEN bureau heeft ("uitnodiging_open"), heeft geen app om in te landen en gaat naar /auth/uitnodiging, net als de
// link uit de mail of Beheer (/auth/uitnodiging?t=...). Toets: lib/tenancy/__uitnodiging_popup_test.ts.

/** Waar een nieuw ingericht bureau landt: Instellingen, bij de kaart van Google Ads. */
export const NA_AANMELDEN = "/settings?welkom=1#google-ads";
/** Het scherm met de vragen na het bevestigen: "Hoor je bij <bureau>?" en "Hoe heet je bureau?". */
export const WELKOM = "/auth/welkom";
/** De open uitnodigingen van een bestaand account (of het token uit de link). */
export const UITNODIGINGEN = "/auth/uitnodiging";
/** Het merkteken in de query waarop de popup na het inloggen de open uitnodigingen leest (alleen dan, niet per pagina). */
export const POPUP_MERKTEKEN = "uitnodigingen";

/** Het pad met ?uitnodigingen=1 erbij (vóór een eventuele #), zonder de rest van de query te raken. */
export function metPopupMerkteken(pad: string): string {
  const hekje = pad.indexOf("#");
  const voor = hekje === -1 ? pad : pad.slice(0, hekje);
  const na = hekje === -1 ? "" : pad.slice(hekje);
  if (new URLSearchParams(voor.split("?")[1] ?? "").get(POPUP_MERKTEKEN) === "1") return pad;
  return `${voor}${voor.includes("?") ? "&" : "?"}${POPUP_MERKTEKEN}=1${na}`;
}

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
    // Een vers account met een open uitnodiging: het acceptatiescherm (bureau, rol, Accepteren of Eigen bureau maken).
    case "uitnodiging_open": return standaard.startsWith(UITNODIGINGEN) ? standaard : UITNODIGINGEN;
    case "keuze_domein":
    case "naam_nodig":
    case "wacht_op_bureau": return WELKOM;
    // Al lid van een bureau met open uitnodigingen: gewoon de app in, met het merkteken voor de popup (besluit eigenaar
    // 11 december 2026). Is het vervolg de uitnodigingspagina zelf (het token uit de link), dan blijft dat zo.
    case "niet_nodig":
      if ((body.openUitnodigingen ?? 0) === 0 || standaard.startsWith(UITNODIGINGEN)) return standaard;
      return metPopupMerkteken(standaard);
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
 * Na een geslaagde login of bevestiging. Voor ELK account (kosten: één aanroep per login, met op de service-rol de
 * stand, de open uitnodigingen en zo nodig het verzoek; minstens vijf lezingen, alleen bij inloggen, niet per pagina): de route beslist (een uitnodiging aannemen, een vraag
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
