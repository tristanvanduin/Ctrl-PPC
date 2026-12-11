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

// Opnieuw proberen helpt alleen bij een storing (5xx, netwerk). Een verwijderd rapport, een verwijderde
// run of een bestand waarvan het object in de opslag ontbreekt (404), en een meekijker zonder toegang
// (401/403), kregen dezelfde belofte "over een paar minuten opnieuw", die nooit uitkomt.
export const RAPPORT_NIET_GEVONDEN = "Dit rapport is niet (meer) te vinden.";
export const RUN_NIET_GEVONDEN = "Deze second opinion is niet (meer) te vinden.";
export const BESTAND_NIET_GEVONDEN = "Dit bestand is niet (meer) te vinden.";
export const RAPPORT_GEEN_TOEGANG = "Je hebt geen toegang tot dit rapport.";
export const RUN_GEEN_TOEGANG = "Je hebt geen toegang tot deze second opinion.";
export const BESTAND_GEEN_TOEGANG = "Je hebt geen toegang tot dit bestand.";

const PER_SOORT = [
  { storing: RAPPORT_NIET_TE_OPENEN, weg: RAPPORT_NIET_GEVONDEN, geenToegang: RAPPORT_GEEN_TOEGANG },
  { storing: RUN_NIET_TE_OPENEN, weg: RUN_NIET_GEVONDEN, geenToegang: RUN_GEEN_TOEGANG },
  { storing: BESTAND_NIET_TE_OPENEN, weg: BESTAND_NIET_GEVONDEN, geenToegang: BESTAND_GEEN_TOEGANG },
] as const;
const VASTE_ZINNEN: readonly string[] = PER_SOORT.flatMap((z) => [z.storing, z.weg, z.geenToegang]);

/**
 * De zin bij een HTTP-status, voor de soort van `standaard` (een van de drie storingszinnen): 404 is
 * "niet (meer) te vinden", 401/403 "geen toegang", al het andere (5xx, onbekend) de storingszin.
 */
export function nietTeOpenenVoorStatus(status: number | null | undefined, standaard: string): string {
  const zinnen = PER_SOORT.find((z) => z.storing === standaard);
  if (!zinnen) return standaard;
  if (status === 404) return zinnen.weg;
  if (status === 401 || status === 403) return zinnen.geenToegang;
  return zinnen.storing;
}

/**
 * De zin uit een antwoord van een van die routes. Met een status beslist die (404, 401/403, de rest
 * de storingszin); een weigering van de poortwachter (403 met zijn eigen tekst) wordt zo "geen
 * toegang". Zonder status komt alleen een van de vaste zinnen door; al het andere wordt `standaard`,
 * zodat een ruwe fout van ergens onderweg de gebruiker niet bereikt.
 */
export function openMelding(body: unknown, standaard: string, status?: number | null): string {
  if (status === 404 || status === 401 || status === 403) return nietTeOpenenVoorStatus(status, standaard);
  const fout = (body as { error?: unknown } | null)?.error;
  if (typeof fout !== "string") return standaard;
  return VASTE_ZINNEN.includes(fout) ? fout : standaard;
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
    return { fout: openMelding(body, BESTAND_NIET_TE_OPENEN, res.status) };
  } catch {
    return { fout: BESTAND_NIET_TE_OPENEN };
  }
}
