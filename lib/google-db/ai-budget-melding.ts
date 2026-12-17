// De AI-budgetgrens van het platform, zichtbaar voor de platformbeheerder (17 december 2026: de maandanalyse
// kreeg "OpenRouter 403: Budget limit exceeded (monthly limit)" en niemand zag het behalve wie de analyse startte).
//
// rustigFoutAntwoord (rustige-fout-server.ts) schrijft bij een herkende budgetweigering één rij in alerts_log
// per UTC-dag (event_type AI_BUDGET_EVENT; geen migratie, alerts_log is vrije tekst). /api/admin/datastand
// (alleen platform) leest de laatste van de afgelopen AI_BUDGET_VENSTER_UREN uur, en de meldingenbel en
// Beheer ("Datastand per klant") tonen hem. Gebruikers zien alleen de vaste zin.

import type { SupabaseClient } from "@supabase/supabase-js";

export const AI_BUDGET_EVENT = "ai_budget_bereikt";

/** Zolang na de laatste weigering staat de melding in de bel. */
export const AI_BUDGET_VENSTER_UREN = 24;

/** Eén rij per UTC-dag. Puur. */
export function aiBudgetDedupeSleutel(nu: Date): string {
  return `platform:${AI_BUDGET_EVENT}:${nu.toISOString().slice(0, 10)}`;
}

/** De melding voor de bel van de platformbeheerder, of null. Puur. */
export function aiBudgetMelding(laatst: string | null): { clientId: string; clientName: string; severity: "critical"; message: string; href: string } | null {
  if (!laatst) return null;
  const t = Date.parse(laatst);
  if (!Number.isFinite(t)) return null;
  const wanneer = new Date(t).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  return {
    clientId: "",
    clientName: "AI-budget platform",
    severity: "critical",
    message: `OpenRouter weigerde een AI-aanroep op het maandbudget (laatst ${wanneer}). Analyses draaien niet tot het budget is verhoogd of de maand om is.`,
    href: "/admin",
  };
}

/** De laatste budgetweigering in het venster (ISO) of null. Alleen lezen; een leesfout is null. */
export async function leesAiBudgetStand(db: SupabaseClient, nu: number = Date.now()): Promise<string | null> {
  try {
    const vanaf = new Date(nu - AI_BUDGET_VENSTER_UREN * 3_600_000).toISOString();
    const { data, error } = await db.from("alerts_log").select("sent_at").eq("event_type", AI_BUDGET_EVENT)
      .gte("sent_at", vanaf).order("sent_at", { ascending: false }).limit(1);
    if (error || !Array.isArray(data) || data.length === 0) return null;
    const v = (data[0] as { sent_at?: unknown }).sent_at;
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}
