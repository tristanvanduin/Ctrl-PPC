// De invoer van waardeBetekenisvol (lib/indeling/waarde-betekenisvol.ts) voor een Google-klant, uit de
// tabellen die de nachtsync vult. Alleen SELECTs, geen Google-operatie. Gedeeld door het dashboard
// (/api/google-ads/client-data, veld waardeSignaal) en het klantrapport (rapport-indeling.ts), zodat de
// band en de PDF dezelfde regel op dezelfde rijen toepassen.
//
// De bronnen:
//   ads_campaign_monthly            de kosten per campagne over de lopende en de twee vorige maanden
//   ads_campaign_metadata           de biedstrategie per campagne (campaign.bidding_strategy_type)
//   ads_conversion_actions          type, standaardwaarde en "altijd de standaardwaarde" per actie (127)
//   ads_conversion_action_monthly   conversies en waarde per actie per campagne per maand, twaalf maanden (127)
// Een bron die niet te lezen is, wordt null (de regel werkt met wat er is); alle vier niet: null.

import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays, today } from "@/lib/reporting-date";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { waardeBetekenisvol, type WaardeInvoer, type WaardeOordeel } from "@/lib/indeling/waarde-betekenisvol";

const getal = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export interface WaardeRuweRijen {
  campagneMaanden: ReadonlyArray<{ campaign_id: string; cost: unknown }> | null;
  campagneMeta: ReadonlyArray<{ campaign_id: string; bidding_strategy: string | null }> | null;
  acties: ReadonlyArray<{ conversion_action_id: string; type: string | null; default_value?: unknown; always_use_default_value?: boolean | null }> | null;
  actieMaanden: ReadonlyArray<{ conversion_action_id: string; month: string; conversions: unknown; conversions_value: unknown }> | null;
}

/** De ruwe rijen in de vorm van de regel. Zuiver, voor de test. */
export function waardeInvoerUitRijen(r: WaardeRuweRijen): WaardeInvoer {
  let campagnes: WaardeInvoer["campagnes"] = null;
  if (r.campagneMaanden) {
    const strategie = new Map((r.campagneMeta ?? []).map((m) => [String(m.campaign_id), m.bidding_strategy]));
    const kosten = new Map<string, number>();
    for (const c of r.campagneMaanden) kosten.set(String(c.campaign_id), (kosten.get(String(c.campaign_id)) ?? 0) + getal(c.cost));
    campagnes = [...kosten.entries()].map(([id, k]) => ({ kosten: k, biedstrategie: strategie.get(id) ?? null }));
  }
  return {
    campagnes,
    acties: r.acties ? r.acties.map((a) => ({
      id: String(a.conversion_action_id), type: a.type,
      standaardwaarde: a.default_value === null || a.default_value === undefined ? null : getal(a.default_value),
      altijdStandaard: a.always_use_default_value === true,
    })) : null,
    actieMaanden: r.actieMaanden ? r.actieMaanden.map((m) => ({
      actieId: String(m.conversion_action_id), maand: String(m.month).slice(0, 7), conversies: getal(m.conversions), waarde: getal(m.conversions_value),
    })) : null,
  };
}

/** Het oordeel voor deze klant; null als niets te lezen was. Gooit nooit. */
export async function leesWaardeSignaal(sb: SupabaseClient, clientId: string, vandaag: string = today()): Promise<WaardeOordeel | null> {
  const drieMaanden = `${addDays(`${vandaag.slice(0, 7)}-01`, -62).slice(0, 7)}-01`;
  const twaalfMaanden = `${addDays(`${vandaag.slice(0, 7)}-01`, -334).slice(0, 7)}-01`;
  const lees = async <T>(tabel: string, select: string, filter: ((q: unknown) => unknown) | null, volgorde: readonly string[]): Promise<T[] | null> => {
    type Q = { order: (k: string) => Q; gte: (k: string, v: string) => Q; range: (a: number, b: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }> };
    try {
      const uit = await alleRijen<T>((van, tot) => {
        let q = sb.from(tabel).select(select).eq("client_id", clientId) as unknown as Q;
        if (filter) q = filter(q) as Q;
        for (const k of volgorde) q = q.order(k);
        return q.range(van, tot);
      }, `${tabel} (waardesignaal)`, { max: 20_000 });
      return uit.rijen;
    } catch {
      return null;
    }
  };
  const vanaf = (kolom: string, waarde: string) => (q: unknown) => (q as { gte: (k: string, v: string) => unknown }).gte(kolom, waarde);
  const [campagneMaanden, campagneMeta, acties, actieMaanden] = await Promise.all([
    lees<{ campaign_id: string; cost: unknown }>("ads_campaign_monthly", "campaign_id, month, cost, id", vanaf("month", drieMaanden), ["month", "id"]),
    lees<{ campaign_id: string; bidding_strategy: string | null }>("ads_campaign_metadata", "campaign_id, bidding_strategy, id", null, ["campaign_id", "id"]),
    lees<{ conversion_action_id: string; type: string | null; default_value: unknown; always_use_default_value: boolean | null }>(
      "ads_conversion_actions", "conversion_action_id, type, default_value, always_use_default_value", null, ["conversion_action_id"]),
    lees<{ conversion_action_id: string; month: string; conversions: unknown; conversions_value: unknown }>(
      "ads_conversion_action_monthly", "conversion_action_id, month, campaign_id, conversions, conversions_value", vanaf("month", twaalfMaanden), ["month", "campaign_id", "conversion_action_id"]),
  ]);
  return waardeBetekenisvol(waardeInvoerUitRijen({ campagneMaanden, campagneMeta, acties, actieMaanden }));
}
