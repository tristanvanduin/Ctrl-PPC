// De wekelijkse domeincontrole (besluit eigenaar 10 december 2026): gaan de advertenties van een gekoppeld account
// naar een ANDER domein dan dat van de klant, dan ziet de PLATFORMBEHEERDER dat: per koppeling in
// kanaal_koppelingen.controle_*, en daaruit in de meldingenbel en in Beheer "Datastand per klant"
// (lib/sync/platform-datastand.ts). Plus één melding via notify (alerts_log, en Slack als dat is ingesteld) met
// ALLEEN het aantal: geen klant-id's of domeinen naar Slack (Slack staat niet in docs/subverwerkers.md). Gebruikers
// zien niets: de matrix toont de controle alleen aan het platform (bouwMatrix, isPlatform), en de tabel is voor
// ingelogde gebruikers alleen voor het platform leesbaar (migratie 137).
//
// Waarom: een verkeerde koppeling (Acme NL aan Acme BE, of een account dat een bureau voor een andere klant is gaan
// gebruiken) geeft geen fout. De sync draait, de cijfers komen binnen, en ze horen bij iemand anders.
//
// Wat telt als afwijking (puur, controleerDomeinen):
//   ander_domein  het account heeft domeinen, de klant heeft domeinen, en geen enkel domein van het account is van de
//                 klant of is het domein waarop de koppeling ooit gelegd werd (het bewijs in het grootboek);
//   verdwenen     het account staat niet meer in de catalogus van het bureau (geen toegang meer, of gesloten).
// Geen domeinen aan een van beide kanten is GEEN afwijking: dan is er niets te vergelijken.

import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/lib/notifications";
import { logger } from "@/lib/logger";
import { PLATFORMS, type Platform } from "./matcher";
import { vernieuwCatalogus, bureauKanalen, type HaalCatalogus } from "./matrix";
import { leesCatalogus, leesGrootboek, leesKlantSignalen, migratieAanwezig, zetControle, type CatalogusRegel, type GrootboekRij } from "./opslag";
import { klantenlijstVoor } from "@/lib/tenancy/klanten";
import { ALL_CLIENTS } from "@/lib/auth/roles";

export interface Afwijking {
  koppelingId: string;
  clientId: string;
  platform: Platform;
  accountId: string;
  soort: "ander_domein" | "verdwenen";
  /** Voor de melding: de domeinen van het account tegen die van de klant. */
  accountDomeinen: string[];
  klantDomeinen: string[];
}

/** Het domein waarop de koppeling gelegd werd, uit het bewijs ("Advertenties gaan naar hetzelfde domein: x"). */
export function bewijsDomeinen(b: Record<string, unknown>): string[] {
  const regels = Array.isArray(b.regels) ? (b.regels as { signaal?: unknown; tekst?: unknown; richting?: unknown }[]) : [];
  return regels
    .filter((r) => r.signaal === "domein" && r.richting === "voor" && typeof r.tekst === "string")
    .map((r) => String(r.tekst).split(": ").pop() ?? "")
    .filter(Boolean);
}

export function controleerDomeinen(
  koppelingen: readonly GrootboekRij[],
  catalogus: readonly CatalogusRegel[],
  klantDomeinen: ReadonlyMap<string, readonly string[]>,
): { afwijkingen: Afwijking[]; gecontroleerd: string[] } {
  const afwijkingen: Afwijking[] = [];
  const gecontroleerd: string[] = [];
  for (const k of koppelingen) {
    if (k.stand !== "gekoppeld") continue;
    gecontroleerd.push(k.id);
    const acc = catalogus.find((c) => c.platform === k.platform && c.accountId === k.accountId);
    const klant = [...(klantDomeinen.get(k.clientId) ?? [])];
    if (!acc) {
      afwijkingen.push({ koppelingId: k.id, clientId: k.clientId, platform: k.platform, accountId: k.accountId, soort: "verdwenen", accountDomeinen: [], klantDomeinen: klant });
      continue;
    }
    const toegestaan = new Set([...klant, ...bewijsDomeinen(k.bewijs)]);
    if (acc.domeinen.length === 0 || toegestaan.size === 0) continue;
    if (acc.domeinen.some((d) => toegestaan.has(d))) continue;
    afwijkingen.push({ koppelingId: k.id, clientId: k.clientId, platform: k.platform, accountId: k.accountId, soort: "ander_domein", accountDomeinen: acc.domeinen, klantDomeinen: klant });
  }
  return { afwijkingen, gecontroleerd };
}

export function afwijkingTekst(a: Afwijking): string {
  if (a.soort === "verdwenen") return "verdwenen: het account staat niet meer in de catalogus van het bureau";
  return `ander domein: account ${a.accountDomeinen.slice(0, 3).join(", ")}; klant ${a.klantDomeinen.slice(0, 3).join(", ") || "onbekend"}`;
}

/** De tekst van de melding: alleen het aantal en waar de details staan (geen klant-id's of domeinen naar Slack). */
export function kernfeitDomeinControle(aantal: number): string {
  return `Kanaalkoppelingen: ${aantal} afwijking(en) bij de wekelijkse domeincontrole. Details in Beheer, Datastand per klant.`;
}

export interface ControleUitkomst {
  ok: boolean;
  reden?: string;
  bureaus: number;
  gecontroleerd: number;
  afwijkingen: number;
}

/**
 * De ronde over alle bureaus met koppelingen in het grootboek: catalogus vernieuwen (live, tenzij `vernieuwen` false),
 * vergelijken, de uitkomst per koppeling wegschrijven, en één melding aan het platform als er afwijkingen zijn.
 */
export async function wekelijkseDomeinControle(
  db: SupabaseClient,
  opties: { vernieuwen?: boolean; haalVoor?: (agencyId: string) => HaalCatalogus; deadlineMs?: number; nu?: () => number } = {},
): Promise<ControleUitkomst> {
  if (!(await migratieAanwezig(db))) return { ok: true, reden: "migratie 137 niet gedraaid: niets te controleren", bureaus: 0, gecontroleerd: 0, afwijkingen: 0 };
  const { data, error } = await db.from("kanaal_koppelingen").select("agency_id").eq("stand", "gekoppeld").order("agency_id").limit(10_000);
  if (error) return { ok: false, reden: error.message, bureaus: 0, gecontroleerd: 0, afwijkingen: 0 };
  const bureaus = [...new Set(((data ?? []) as { agency_id: string }[]).map((r) => r.agency_id))];
  const nu = opties.nu ?? Date.now;
  let gecontroleerd = 0;
  const alle: Afwijking[] = [];
  for (const agencyId of bureaus) {
    if (opties.deadlineMs !== undefined && nu() >= opties.deadlineMs) break;
    try {
      if (opties.vernieuwen !== false) {
        const kanalen = await bureauKanalen(db, agencyId);
        // Doel "controle": de gekoppelde accounts krijgen eerst verse signalen (catalogus.ts, SignaalVoorrang).
        if (kanalen.size > 0) await vernieuwCatalogus(db, agencyId, opties.haalVoor?.(agencyId), opties.deadlineMs, "controle");
      }
      const lijst = await klantenlijstVoor(db, { isPlatform: false, agencyIds: [agencyId], scope: ALL_CLIENTS });
      if (!lijst.ok) throw new Error(lijst.fout);
      const [catalogus, grootboek, sig] = await Promise.all([
        leesCatalogus(db, agencyId), leesGrootboek(db, agencyId), leesKlantSignalen(db, agencyId, lijst.klanten.filter((k) => k.source !== "demo")),
      ]);
      const klantDomeinen = new Map(sig.signalen.map((s) => [s.clientId, s.domeinen]));
      const uit = controleerDomeinen(grootboek, catalogus, klantDomeinen);
      for (const id of uit.gecontroleerd) {
        const a = uit.afwijkingen.filter((x) => x.koppelingId === id).map(afwijkingTekst);
        await zetControle(db, id, a);
      }
      gecontroleerd += uit.gecontroleerd.length;
      alle.push(...uit.afwijkingen);
    } catch (e) {
      logger.error(`[kanaal-domeincontrole] bureau ${agencyId}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (alle.length > 0) {
    await notify(db, {
      type: "koppeling_domein_afwijking",
      clientId: null,
      channel: PLATFORMS.filter((p) => alle.some((a) => a.platform === p)).join(","),
      kernfeit: kernfeitDomeinControle(alle.length),
    });
  }
  return { ok: true, bureaus: bureaus.length, gecontroleerd, afwijkingen: alle.length };
}
