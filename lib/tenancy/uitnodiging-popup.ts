// De beslissingen van de uitnodigingspopup (components/layout/uitnodiging-popup.tsx), los van React zodat
// lib/tenancy/__uitnodiging_popup_test.ts ze als gedrag kan toetsen in plaats van als tekst in de bron.
//
// - laadOpenUitnodigingen: neemt het merkteken EEN keer en leest daarna GET /api/uitnodiging. De popup gooit het
//   antwoord niet weg bij een opgeruimd effect: in `next dev` (StrictMode) draait het effect twee keer, de eerste
//   keer neemt het merkteken, de tweede vindt er geen meer. Met een "weg"-vlag bij het opruimen verscheen de popup
//   daar nooit (review 11 december 2026).
// - uitkomstVanAccepteren: alleen een weigering van de server (400, 401, 403, 404, 409) is definitief; een
//   netwerkfout, 429 of 5xx laat de knop staan ("opnieuw"), zodat "probeer het opnieuw" ook kan.
// - beslisSluiten: niet sluiten terwijl Accepteren loopt (anders komt het lidmaatschap tot stand zonder melding en
//   zonder herladen); na een acceptatie herladen, zodat de bureauwissel het nieuwe bureau kent.
// - geldigTot: een ongeldige datum geeft geen RangeError (die zou de app-layout onderuit halen).

export type OpenUitnodiging = { id: string; bureau: string; rol: string; uitgenodigdDoor: string | null; verlooptOp: string };
export type PopupUitkomst = { soort: "lid" | "geweigerd" | "opnieuw"; tekst: string };

/** Statussen waarop opnieuw proberen niets verandert: de server heeft besloten. */
const DEFINITIEF = new Set([400, 401, 403, 404, 409]);

export const OPNIEUW_TEKST = "Accepteren lukte nu niet. Probeer het zo opnieuw.";

/** Leest de open uitnodigingen als het merkteken er stond; anders, of bij een fout, een lege lijst. */
export async function laadOpenUitnodigingen(
  neemMerkteken: () => boolean,
  haal: (url: string, init?: RequestInit) => Promise<Response>,
): Promise<OpenUitnodiging[]> {
  if (!neemMerkteken()) return [];
  const res = await haal("/api/uitnodiging", { cache: "no-store" }).catch(() => null);
  if (!res?.ok) return [];
  const b = (await res.json().catch(() => null)) as { uitnodigingen?: unknown } | null;
  return Array.isArray(b?.uitnodigingen) ? (b.uitnodigingen as OpenUitnodiging[]) : [];
}

/** Wat er onder de uitnodiging staat na Accepteren. `status` is null bij een netwerkfout. */
export function uitkomstVanAccepteren(
  status: number | null,
  body: { bureau?: string; rol?: string; andereBureaus?: boolean; error?: string } | null,
  u: Pick<OpenUitnodiging, "bureau" | "rol">,
): PopupUitkomst {
  if (status !== null && status >= 200 && status < 300) {
    const bureau = body?.bureau || u.bureau;
    const wissel = body?.andereBureaus !== false ? ` Je werkt nog in je huidige bureau; wissel bovenin naar ${bureau} om daar te werken.` : "";
    return { soort: "lid", tekst: `Je bent nu lid van ${bureau} als ${body?.rol || u.rol}.${wissel}` };
  }
  if (status !== null && DEFINITIEF.has(status)) {
    const tekst = typeof body?.error === "string" && body.error.trim() ? body.error : "Deze uitnodiging kan niet meer worden aangenomen.";
    return { soort: "geweigerd", tekst };
  }
  return { soort: "opnieuw", tekst: OPNIEUW_TEKST };
}

/** Wat een sluitverzoek (Later, Escape) doet. */
export function beslisSluiten(s: { bezig: boolean; iemandAangenomen: boolean }): "negeer" | "sluit" | "sluit_en_herlaad" {
  if (s.bezig) return "negeer";
  return s.iemandAangenomen ? "sluit_en_herlaad" : "sluit";
}

const DATUM = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "long" });

/** "geldig tot 18 december", of niets bij een ongeldige datum. */
export function geldigTot(verlooptOp: string): string {
  const d = new Date(verlooptOp);
  return Number.isNaN(d.getTime()) ? "" : `, geldig tot ${DATUM.format(d)}`;
}
