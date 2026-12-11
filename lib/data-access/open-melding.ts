// Wat een gebruiker ziet als een opgeslagen rapport, een second-opinion-run of een bestand nu niet te
// openen is. Nooit de ruwe tekst van Supabase (zelfde regel als lib/google-db/rustige-fout.ts): die
// gaat naar de serverlog. Op 11 december 2026 stond in Bestanden "Downloaden mislukt:
// SOP-Tweewekelijks-2026-12-06.pdf: Object not found".
//
// Waarom deze drie via een server-route lopen: de browser las client_reports en second_opinion_runs
// rechtstreeks bij Supabase REST met de anon-sleutel als Bearer, dus zonder de sessie van de gebruiker.
// RLS (client_id in app_zichtbare_klanten()) geeft anon niets, dus een rapport of run openen toonde
// stil niets. Een bestand downloaden maakte de signed URL in de browser. Nu leest de server met de
// service-rol, NA de klanttoets (vereisKlantToegangVoorRij), en altijd op client_id EN id.
//
// Puur: geen serverimports, zodat de componenten dezelfde zinnen kunnen tonen.

export const RAPPORT_NIET_TE_OPENEN = "Dit rapport is nu even niet te openen. Probeer het over een paar minuten opnieuw.";
export const RUN_NIET_TE_OPENEN = "Deze second opinion is nu even niet te openen. Probeer het over een paar minuten opnieuw.";
export const BESTAND_NIET_TE_OPENEN = "Dit bestand is nu even niet te openen. Probeer het over een paar minuten opnieuw.";

/**
 * De zin uit een antwoord van een van die routes, of de vaste zin als het antwoord er geen heeft.
 * Alleen een van de drie vaste zinnen (of een korte weigering van de poortwachter) komt door; al het
 * andere wordt de vaste zin, zodat een ruwe fout van ergens onderweg de gebruiker niet bereikt.
 */
export function openMelding(body: unknown, standaard: string): string {
  const fout = (body as { error?: unknown } | null)?.error;
  if (typeof fout !== "string") return standaard;
  return [RAPPORT_NIET_TE_OPENEN, RUN_NIET_TE_OPENEN, BESTAND_NIET_TE_OPENEN].includes(fout) ? fout : standaard;
}

/**
 * Haal de tijdelijke link voor een bestand op bij de server (app/api/client-files/link). Geeft de url,
 * of een vaste zin om te tonen. Ook een netwerkfout of een onleesbaar antwoord wordt die zin.
 */
export async function haalBestandLink(
  clientId: string,
  fileId: string,
  ophalen: typeof fetch = fetch,
): Promise<{ url: string } | { fout: string }> {
  try {
    const res = await ophalen(`/api/client-files/link?client_id=${encodeURIComponent(clientId)}&file_id=${encodeURIComponent(fileId)}`);
    const body = await res.json().catch(() => null);
    const url = (body as { url?: unknown } | null)?.url;
    if (res.ok && typeof url === "string" && url) return { url };
    return { fout: openMelding(body, BESTAND_NIET_TE_OPENEN) };
  } catch {
    return { fout: BESTAND_NIET_TE_OPENEN };
  }
}
