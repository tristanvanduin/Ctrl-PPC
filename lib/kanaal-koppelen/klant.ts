// Bij de klant: alleen WELKE kanalen er hangen, met een link naar het scherm Koppelingen (besluit eigenaar
// 10 december 2026, punt 5). Geen account-ids, geen bewijs: dat staat op het bureauscherm, voor wie koppelingen beheert.
// Leest de drie koppeltabellen; werkt dus ook zonder migratie 137.

import type { SupabaseClient } from "@supabase/supabase-js";
import { eis } from "@/lib/analysis/db-veilig";
import type { Platform } from "./matcher";

export interface KlantKanaal {
  platform: Platform;
  gekoppeld: boolean;
  /** De toegang is verlopen (status expired): opnieuw koppelen. */
  opnieuwKoppelen: boolean;
}

export function kanaalUitRij(platform: Platform, rij: { status: string | null } | undefined): KlantKanaal {
  const status = rij?.status ?? null;
  return { platform, gekoppeld: !!rij && status !== "disabled", opnieuwKoppelen: status === "expired" };
}

export async function gekoppeldeKanalen(db: SupabaseClient, clientId: string): Promise<KlantKanaal[]> {
  const [meta, linkedin, microsoft] = await Promise.all([
    db.from("meta_connections").select("status").eq("client_id", clientId).limit(1),
    db.from("linkedin_connections").select("status").eq("client_id", clientId).limit(1),
    db.from("microsoft_connections").select("status").eq("client_id", clientId).limit(1),
  ]);
  return [
    kanaalUitRij("meta", (eis(meta, "meta_connections (kanalen)") as { status: string | null }[])[0]),
    kanaalUitRij("linkedin", (eis(linkedin, "linkedin_connections (kanalen)") as { status: string | null }[])[0]),
    kanaalUitRij("microsoft", (eis(microsoft, "microsoft_connections (kanalen)") as { status: string | null }[])[0]),
  ];
}
