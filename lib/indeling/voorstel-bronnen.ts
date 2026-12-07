// Het voorstel voor een lijst klanten, uit de rijen van de database.
//
// Twee lezers: de bulklijst in het beheer (app/api/indeling/bureau, met de service-rol) en de
// proefmeting (scripts/meet-sjabloonvoorstel.ts, met SQL via de beheer-API). Ze halen hun rijen elk
// op hun eigen manier op, maar rekenen hier met dezelfde functie: anders kon de meting een andere
// verdeling laten zien dan de lijst die het bureau daarna te zien krijgt.
//
// Omzet en kosten komen uit blended_account_monthly (de view op fact_core, alle kanalen met een
// maandrij). Die telt de STANDAARD-conversieselectie, niet die van de klant (zie de kop van
// lib/analysis/channel-conversion-config.ts); voor omzet en kosten maakt dat niets uit, want de
// selectie gaat over conversies.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  beginTwaalfMaanden, stelSjabloonVoor, voorstelInvoerUitBronnen, voorstelUitRegels,
  type SjabloonId, type Voorstel, type VoorstelInstellingen,
} from "@/lib/benchmark/sjabloon-voorstel";
import { aankomendeBeurs } from "./beurs-editie";
import { leesKeuzes } from "./keuze-opslag";
import { alleRijen } from "@/lib/analysis/db-veilig";

export interface KlantBron { clientId: string; naam: string; agencyId: string | null }

/** Een maandrij uit blended_account_monthly; de getallen komen als tekst of getal binnen. */
export interface MaandRij { client_id: string; channel: string | null; spend: unknown; conversion_value: unknown }

export interface VoorstelRij {
  clientId: string;
  naam: string;
  agencyId: string | null;
  /** Wat het bureau koos, of null. */
  gekozen: SjabloonId | null;
  /** Wat de regels voorstellen, los van de keuze. */
  voorstel: Voorstel;
  /** Wat er nu geldt: de keuze, anders het voorstel. */
  geldt: SjabloonId;
  omzet12m: number;
  kosten12m: number;
}

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/**
 * Omzet, kosten en het LinkedIn-signaal per klant, over de rijen die de aanroeper gaf (het venster
 * zit in zijn query). Gedeeld door de bulklijst en de kanaaltaal van het klantrapport
 * (lib/client-reports/rapport-indeling.ts): één optelling.
 */
export function somPerKlant(maanden: readonly MaandRij[]): Map<string, { omzet: number; kosten: number; linkedin: boolean }> {
  const som = new Map<string, { omzet: number; kosten: number; linkedin: boolean }>();
  for (const r of maanden) {
    const s = som.get(r.client_id) ?? { omzet: 0, kosten: 0, linkedin: false };
    s.omzet += getal(r.conversion_value);
    s.kosten += getal(r.spend);
    // Dezelfde definitie als linkedinUitgavenTwaalfMaanden op het Overzicht; het venster zit hier in de query.
    if (r.channel === "linkedin_ads" && getal(r.spend) > 0) s.linkedin = true;
    som.set(r.client_id, s);
  }
  return som;
}

/** Zuiver: de rijen naar een voorstel per klant, in de volgorde van `klanten`. */
export function bouwVoorstelRijen(b: {
  klanten: readonly KlantBron[];
  instellingen: ReadonlyMap<string, VoorstelInstellingen>;
  maanden: readonly MaandRij[];
  keuzes: ReadonlyMap<string, SjabloonId>;
  vandaag: string;
}): VoorstelRij[] {
  const som = somPerKlant(b.maanden);
  return b.klanten.map((k) => {
    const s = som.get(k.clientId);
    const inst = b.instellingen.get(k.clientId) ?? null;
    const gekozen = b.keuzes.get(k.clientId) ?? null;
    // Geen enkele maandrij: onbekend en niet nul. Een klant zonder sync is geen leadklant.
    const invoer = voorstelInvoerUitBronnen({
      instellingen: inst,
      omzet12m: s ? s.omzet : null,
      kosten12m: s ? s.kosten : null,
      heeftLinkedIn: !!s?.linkedin,
      aankomendeBeurs: aankomendeBeurs(inst?.rai_events, b.vandaag),
      gekozen,
    });
    return {
      clientId: k.clientId, naam: k.naam, agencyId: k.agencyId,
      gekozen,
      voorstel: voorstelUitRegels(invoer),
      geldt: stelSjabloonVoor(invoer).sjabloon,
      omzet12m: s?.omzet ?? 0,
      kosten12m: s?.kosten ?? 0,
    };
  });
}

/** De kolommen van client_settings die het voorstel leest. */
export const INSTELLING_KOLOMMEN = "client_id, bedrijfsmodel, niche, sector, aov_segment, merchant_account_id, rai_events, channel_conversion_config";

/** De klanten van een bureau, één per client_id (een klant met meer accounts staat er één keer). */
export function klantenUitAccounts(rijen: ReadonlyArray<{ client_id: unknown; name: unknown; agency_id: unknown; is_primary?: unknown }>): KlantBron[] {
  const per = new Map<string, KlantBron & { primair: boolean }>();
  for (const r of rijen) {
    const id = String(r.client_id ?? "");
    if (!id) continue;
    const primair = r.is_primary === true;
    const bestaand = per.get(id);
    if (bestaand && (bestaand.primair || !primair)) continue;
    per.set(id, { clientId: id, naam: typeof r.name === "string" && r.name ? r.name : id, agencyId: r.agency_id ? String(r.agency_id) : null, primair });
  }
  return [...per.values()]
    .map(({ primair: _p, ...k }) => k)
    .sort((a, b) => a.naam.localeCompare(b.naam, "nl"));
}

/** De rijen ophalen met een Supabase-client (de service-rol in de route). */
export async function laadVoorstelRijen(db: SupabaseClient, klanten: readonly KlantBron[], vandaag: string): Promise<VoorstelRij[]> {
  const ids = klanten.map((k) => k.clientId);
  if (ids.length === 0) return [];
  const [inst, maanden, keuzes] = await Promise.all([
    db.from("client_settings").select(INSTELLING_KOLOMMEN).in("client_id", ids),
    alleRijen<MaandRij>(
      (van, tot) => db.from("blended_account_monthly").select("client_id, month, channel, spend, conversion_value")
        .in("client_id", ids).gte("month", beginTwaalfMaanden(vandaag))
        .order("client_id").order("month").order("channel").range(van, tot),
      "blended_account_monthly (sjabloonvoorstel)",
    ),
    leesKeuzes(db, ids),
  ]);
  if (inst.error) throw new Error(`client_settings: ${inst.error.message}`);
  if (keuzes.error) throw new Error(`app_settings: ${keuzes.error}`);
  const instellingen = new Map(((inst.data ?? []) as Array<VoorstelInstellingen & { client_id: string }>).map((r) => [String(r.client_id), r]));
  const keuzeMap = new Map([...keuzes.keuzes].map(([id, k]) => [id, k.sjabloon]));
  return bouwVoorstelRijen({ klanten, instellingen, maanden: maanden.rijen, keuzes: keuzeMap, vandaag });
}
