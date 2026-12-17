// De Second Opinion start de website-analyse zelf als er geen verse meting is (hoogstens 30 dagen oud), via een
// interne aanroep op de eigen origin: zo komt Chromium niet in de bundel van de SO-route (next.config.ts). Mislukt de
// meting of duurt hij te lang, dan gaat de audit door en staan #1-8 op "Niet beoordeeld" met de reden. Een mislukte
// poging (geen enkele pagina geladen) telt niet als verse meting, maar wordt dezelfde dag niet herhaald.
//
// Een meting is ook niet vers (en een mislukte poging wordt wel herhaald) als het bureau de website of concurrenten
// daarna wijzigde (invoerGewijzigd): anders telden opgegeven concurrenten tot 30 dagen lang niet mee (review 17 december
// 2026). De nieuwe meting legt vast wat opgegeven was, dus dit leidt niet tot een meting bij elke Second Opinion. Zijn
// de klantfeiten niet te lezen, dan geldt de oude regel (alleen de leeftijd).

import type { SupabaseClient } from "@supabase/supabase-js";
import { interneAanroep, type InternAntwoord } from "@/lib/scheduler/interne-aanroep";
import { interneHeaders } from "@/lib/scheduler/sop-cron-stappen";
import { leesWebsiteFeitenOfNull } from "./invoer";
import { invoerGewijzigd, leesLaatsteWebsiteAudit, POGING_PAUZE_DAGEN } from "./opslag";

/** De deadline van de interne aanroep: het budget van de meting (240 s) plus marge. */
export const WEBSITE_START_TIMEOUT_MS = 255_000;

export type MetingStart = "al_vers" | "al_geprobeerd" | "gemeten" | "mislukt";

export async function zorgVoorVerseWebsiteMeting(
  supabase: SupabaseClient,
  clientId: string,
  vandaag: string,
  origin: string,
  roep: (url: string, o: { method: "POST"; headers: Record<string, string>; body: string; timeoutMs: number }) => Promise<InternAntwoord> = interneAanroep,
): Promise<{ uitkomst: MetingStart; detail: string | null }> {
  const stand = await leesLaatsteWebsiteAudit(supabase, clientId, vandaag).catch(() => null);
  const opgegeven = stand && "resultaat" in stand ? await leesWebsiteFeitenOfNull(supabase, clientId).catch(() => null) : null;
  const gewijzigd = !!(opgegeven && stand && "resultaat" in stand && invoerGewijzigd(stand.resultaat, opgegeven));
  if (stand?.soort === "vers" && !gewijzigd) return { uitkomst: "al_vers", detail: null };
  // Gewijzigd, maar een nieuwere poging met DEZE invoer mislukte vandaag al: niet bij elke Second Opinion opnieuw.
  if (stand?.soort === "vers" && stand.poging && opgegeven && stand.poging.leeftijd < POGING_PAUZE_DAGEN && !invoerGewijzigd(stand.poging.resultaat, opgegeven)) {
    return { uitkomst: "al_geprobeerd", detail: null };
  }
  // Een poging van vandaag laadde geen enkele pagina: niet bij elke Second Opinion opnieuw tot 255 s wachten, maar
  // morgen weer proberen (POGING_PAUZE_DAGEN). De punten staan dan op "Niet beoordeeld" met de reden van die poging.
  if (stand?.soort === "poging_mislukt" && stand.leeftijd < POGING_PAUZE_DAGEN && !gewijzigd) return { uitkomst: "al_geprobeerd", detail: null };
  try {
    const res = await roep(`${origin}/api/analysis/website-audit`, {
      method: "POST",
      headers: interneHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({ client_id: clientId }),
      timeoutMs: WEBSITE_START_TIMEOUT_MS,
    });
    if (res.ok) return { uitkomst: "gemeten", detail: null };
    return { uitkomst: "mislukt", detail: typeof res.data.error === "string" ? res.data.error.slice(0, 160) : `status ${res.status}` };
  } catch (e) {
    return { uitkomst: "mislukt", detail: e instanceof Error ? e.message.slice(0, 160) : String(e).slice(0, 160) };
  }
}
