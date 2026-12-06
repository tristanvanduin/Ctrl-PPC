// Waar de sjabloonkeuze per klant staat, tot de eigen tabel er is.
//
// ── WAAROM app_settings EN GEEN NIEUWE KOLOM ────────────────────────────────
//
// Het eindontwerp geeft de indeling een eigen tabel (dashboard_indelingen, migratie 119, fase 3),
// met versies en RLS. Fase 1 en 2 bewaren alleen WELK sjabloon er gekozen is, en mogen geen migratie
// nodig hebben. client_settings heeft geen vrij veld: elke jsonb-kolom daar heeft een eigen lezer
// en een eigen vorm, en er een sleutel bij stoppen zou die lezers een veld laten zien dat ze niet
// kennen. app_settings is een sleutel-waardetabel die er al is (key text, value jsonb).
//
// Eén rij PER KLANT (dashboard_sjabloon:<client_id>) en niet één rij met een object voor iedereen:
// twee mensen die tegelijk voor twee klanten kiezen, overschrijven elkaar dan niet. Een upsert op
// `key` is atomair; een lees-wijzig-schrijf van één gedeelde rij niet.
//
// ── WAT DIT KOST ────────────────────────────────────────────────────────────
//
// Schrijven kan alleen met de service-rol (migratie 115), dus alleen via de route
// (app/api/indeling/sjabloon). Lezen kan elke ingelogde gebruiker buiten de app om, van elk bureau
// (dezelfde beperking die 115 voor de klantenlijst in deze tabel noemt). Wat er dan te zien is: een
// klant-id en een sjabloonnaam. De app leest zelf ook alleen via de route, met de service-rol en
// na de scopetoets. Met fase 3 verhuist de keuze naar dashboard_indelingen en verdwijnt dit.

import type { SupabaseClient } from "@supabase/supabase-js";
import { isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";

export const KEUZE_VOORVOEGSEL = "dashboard_sjabloon:";

export const keuzeSleutel = (clientId: string): string => `${KEUZE_VOORVOEGSEL}${clientId}`;

export interface OpgeslagenKeuze {
  sjabloon: SjabloonId;
  /** ISO-tijdstip van de keuze. */
  gekozenOp: string | null;
  /** Wie koos (gebruikers-id), of null als de controle uit stond. */
  gekozenDoor: string | null;
}

/** De waarde uit de rij, of null als hij er niet (meer) als geldige keuze staat. Een onbekend
 *  sjabloon (een naam die later vervalt) telt als "niets gekozen", niet als fout. */
export function keuzeUitWaarde(value: unknown): OpgeslagenKeuze | null {
  const v = value as { sjabloon?: unknown; gekozen_op?: unknown; gekozen_door?: unknown } | null;
  if (!v || !isSjabloonId(v.sjabloon)) return null;
  return {
    sjabloon: v.sjabloon,
    gekozenOp: typeof v.gekozen_op === "string" ? v.gekozen_op : null,
    gekozenDoor: typeof v.gekozen_door === "string" ? v.gekozen_door : null,
  };
}

/** De rij zoals hij geschreven wordt. */
export function keuzeRij(clientId: string, sjabloon: SjabloonId, door: string | null, nu: string): { key: string; value: Record<string, unknown>; updated_at: string } {
  return { key: keuzeSleutel(clientId), value: { sjabloon, gekozen_op: nu, gekozen_door: door }, updated_at: nu };
}

/** De keuzes van deze klanten. Een klant zonder rij staat er niet in. */
export async function leesKeuzes(db: SupabaseClient, clientIds: readonly string[]): Promise<{ keuzes: Map<string, OpgeslagenKeuze>; error: string | null }> {
  const keuzes = new Map<string, OpgeslagenKeuze>();
  if (clientIds.length === 0) return { keuzes, error: null };
  // In stukken: een .in() met honderden sleutels wordt een te lange URL.
  for (let i = 0; i < clientIds.length; i += 100) {
    const deel = clientIds.slice(i, i + 100);
    const { data, error } = await db.from("app_settings").select("key, value").in("key", deel.map(keuzeSleutel));
    if (error) return { keuzes, error: error.message };
    for (const r of (data ?? []) as Array<{ key: string; value: unknown }>) {
      const k = keuzeUitWaarde(r.value);
      if (k) keuzes.set(r.key.slice(KEUZE_VOORVOEGSEL.length), k);
    }
  }
  return { keuzes, error: null };
}

export async function schrijfKeuzes(
  db: SupabaseClient,
  keuzes: ReadonlyArray<{ clientId: string; sjabloon: SjabloonId }>,
  door: string | null,
): Promise<string | null> {
  if (keuzes.length === 0) return null;
  const nu = new Date().toISOString();
  const { error } = await db.from("app_settings").upsert(keuzes.map((k) => keuzeRij(k.clientId, k.sjabloon, door, nu)), { onConflict: "key" });
  return error ? error.message : null;
}
