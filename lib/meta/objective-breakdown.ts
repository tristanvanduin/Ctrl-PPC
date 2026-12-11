/**
 * Groepeert Meta-campagnes per objective en rekent de OBJECTIVE_EVAL_CRITERIA-metrics uit
 * lib/meta/campaign-types.ts uit tegen echte data.
 *
 * Twee soorten metrics, verschillend behandeld:
 * - Optelbare grootheden (spend, impressions, conversies, ...) worden gesommeerd over dagen
 *   én over de campagnes van het objective.
 * - Verhoudingen die uit twee optelbare componenten zijn af te leiden (cpm, ctr_link, cpa,
 *   roas, ...) worden NA het optellen herberekend uit de sommen -- niet als gemiddelde van de
 *   dagelijkse verhoudingen, want dat weegt een dag met 10 impressies even zwaar als een dag
 *   met 10.000.
 * - Verhoudingen zonder optelbare componenten in dit schema (frequency, hook_rate, hold_rate,
 *   purchase_roas) krijgen een spend-gewogen gemiddelde: de minst verkeerde benadering zonder
 *   de brondata (bijv. het aantal hooks) apart op te slaan.
 *
 * `reach` is een uitzondering die eerlijk blijft staan als wat hij is: een som over dagen,
 * dus een bovengrens op werkelijk uniek bereik (dezelfde persoon op twee dagen telt twee keer).
 * Meta's eigen periode-bereik zou dat deduperen; die cijfers staan niet in meta_campaign_daily.
 */

import { safeDiv } from "../util/math";
import { detectMetaObjective, type MetaObjective, OBJECTIVE_LABELS } from "./campaign-types";

/**
 * Eén dagrij. Een veld dat in de bron leeg is (null), is NIET GEMETEN en blijft null: hier werd het
 * eerder 0, en dan stond er bij twee awareness-campagnes van € 8.400 "Bereik 0, Hook Rate 0,0%,
 * Thruplays 0", en trok een lege frequentie het gewogen gemiddelde naar 0,7.
 */
export interface MetaObjectiveDailyRow {
  entityId: string;
  spend: number;
  impressions: number | null;
  reach: number | null;
  frequency: number | null;
  linkClicks: number | null;
  cpm: number | null;
  cpcLink: number | null;
  ctrLink: number | null;
  conversions: number | null;
  conversionValue: number | null;
  purchaseRoas: number | null;
  cpa: number | null;
  roas: number | null;
  leads: number | null;
  addToCart: number | null;
  initiateCheckout: number | null;
  landingPageViews: number | null;
  videoThruplay: number | null;
  postEngagement: number | null;
  hookRate: number | null;
  holdRate: number | null;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const meet = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/**
 * Een rij uit meta_campaign_daily als dagrij. Alleen spend wordt 0 als hij ontbreekt (hij is het
 * gewicht); elke andere meetwaarde blijft null als hij leeg is: niet gemeten, geen 0.
 */
export function metaObjectiveDagRij(r: Record<string, unknown>): MetaObjectiveDailyRow & { campaignId: string } {
  return {
    campaignId: String(r.entity_id ?? ""), entityId: String(r.entity_id ?? ""),
    spend: num(r.spend), impressions: meet(r.impressions), reach: meet(r.reach), frequency: meet(r.frequency),
    linkClicks: meet(r.link_clicks), cpm: meet(r.cpm), cpcLink: meet(r.cpc_link), ctrLink: meet(r.ctr_link),
    conversions: meet(r.conversions), conversionValue: meet(r.conversion_value), purchaseRoas: meet(r.purchase_roas),
    cpa: meet(r.cpa), roas: meet(r.roas), leads: meet(r.leads), addToCart: meet(r.add_to_cart),
    initiateCheckout: meet(r.initiate_checkout), landingPageViews: meet(r.landing_page_views),
    videoThruplay: meet(r.video_thruplay), postEngagement: meet(r.post_engagement), hookRate: meet(r.hook_rate), holdRate: meet(r.hold_rate),
  };
}

export interface MetaCampaignMeta {
  id: string;
  name: string;
  objective: string | null;
}

export interface ObjectiveCampaignSummary {
  id: string;
  name: string;
  spend: number;
  conversions: number;
  primaryValue: number;
}

export interface MetaObjectiveGroup {
  objective: MetaObjective;
  label: string;
  campaigns: ObjectiveCampaignSummary[];
  spend: number;
  /** Uitgerekende waarde per metric-key uit OBJECTIVE_EVAL_CRITERIA; null = niet te berekenen. */
  metrics: Record<string, number | null>;
}

const gemeten = (v: number | null): v is number => typeof v === "number" && Number.isFinite(v);

/** De som over de dagen die een waarde hebben; 0 zonder enige. Voor spend en de campagnelijst. */
function sum(rows: MetaObjectiveDailyRow[], pick: (r: MetaObjectiveDailyRow) => number | null): number {
  return somOfNull(rows, pick) ?? 0;
}

/** De som over de dagen die een waarde hebben; null als geen enkele dag hem heeft (niet gemeten). */
function somOfNull(rows: MetaObjectiveDailyRow[], pick: (r: MetaObjectiveDailyRow) => number | null): number | null {
  let t = 0, iets = false;
  for (const r of rows) { const v = pick(r); if (gemeten(v)) { t += v; iets = true; } }
  return iets ? t : null;
}

/** Spend-gewogen gemiddelde over de dagen MET een waarde: een ontbrekende waarde weegt niet als 0. */
function weightedAvg(rows: MetaObjectiveDailyRow[], pick: (r: MetaObjectiveDailyRow) => number | null): number | null {
  const weighted = rows.filter((r) => r.spend > 0 && gemeten(pick(r)));
  const totalWeight = weighted.reduce((t, r) => t + r.spend, 0);
  if (totalWeight <= 0) return null;
  return weighted.reduce((t, r) => t + (pick(r) as number) * r.spend, 0) / totalWeight;
}

/** Rekent de volledige metric-set uit voor één groep dagrijen (alle campagnes van één objective). */
function computeMetrics(rows: MetaObjectiveDailyRow[]): Record<string, number | null> {
  const spend = sum(rows, (r) => r.spend);
  const impressions = somOfNull(rows, (r) => r.impressions);
  const linkClicks = somOfNull(rows, (r) => r.linkClicks);
  const conversions = somOfNull(rows, (r) => r.conversions);
  const conversionValue = somOfNull(rows, (r) => r.conversionValue);
  const leads = somOfNull(rows, (r) => r.leads);

  return {
    cpm: safeDiv(spend, impressions === null ? null : impressions / 1000),
    reach: somOfNull(rows, (r) => r.reach),
    frequency: weightedAvg(rows, (r) => r.frequency),
    hook_rate: weightedAvg(rows, (r) => r.hookRate),
    hold_rate: weightedAvg(rows, (r) => r.holdRate),
    video_thruplay: somOfNull(rows, (r) => r.videoThruplay),
    ctr_link: safeDiv(linkClicks, impressions),
    cpc_link: safeDiv(spend, linkClicks),
    link_clicks: linkClicks,
    landing_page_views: somOfNull(rows, (r) => r.landingPageViews),
    post_engagement: somOfNull(rows, (r) => r.postEngagement),
    leads,
    cpa: safeDiv(spend, conversions),
    roas: safeDiv(conversionValue, spend),
    purchase_roas: weightedAvg(rows, (r) => r.purchaseRoas),
    conversion_value: conversionValue,
    conversions,
    add_to_cart: somOfNull(rows, (r) => r.addToCart),
    initiate_checkout: somOfNull(rows, (r) => r.initiateCheckout),
  };
}

/**
 * Groepeert per objective en rekent per groep de metrics uit. Alleen objectives met minstens
 * één campagne komen in de uitkomst -- geen lege tabs met een "niet te berekenen"-bord voor een
 * objective dat deze klant helemaal niet voert.
 */
export function buildMetaObjectiveBreakdown(
  campaigns: MetaCampaignMeta[],
  daily: (MetaObjectiveDailyRow & { campaignId: string })[],
): MetaObjectiveGroup[] {
  const objectiveByCampaign = new Map<string, MetaObjective>();
  for (const c of campaigns) {
    const objective = detectMetaObjective(c.objective, c.name);
    if (objective) objectiveByCampaign.set(c.id, objective);
  }

  const byObjective = new Map<MetaObjective, string[]>();
  for (const [campaignId, objective] of objectiveByCampaign) {
    if (!byObjective.has(objective)) byObjective.set(objective, []);
    byObjective.get(objective)!.push(campaignId);
  }

  const nameById = new Map(campaigns.map((c) => [c.id, c.name]));
  const rowsByCampaign = new Map<string, MetaObjectiveDailyRow[]>();
  for (const row of daily) {
    if (!rowsByCampaign.has(row.campaignId)) rowsByCampaign.set(row.campaignId, []);
    rowsByCampaign.get(row.campaignId)!.push(row);
  }

  const groups: MetaObjectiveGroup[] = [];
  for (const [objective, campaignIds] of byObjective) {
    const rows = campaignIds.flatMap((id) => rowsByCampaign.get(id) ?? []);
    const campaignSummaries: ObjectiveCampaignSummary[] = campaignIds.map((id) => {
      const campRows = rowsByCampaign.get(id) ?? [];
      return {
        id,
        name: nameById.get(id) ?? id,
        spend: sum(campRows, (r) => r.spend),
        conversions: sum(campRows, (r) => r.conversions),
        primaryValue: sum(campRows, (r) => r.conversions) || sum(campRows, (r) => r.leads) || sum(campRows, (r) => r.linkClicks),
      };
    }).sort((a, b) => b.spend - a.spend);

    groups.push({
      objective,
      label: OBJECTIVE_LABELS[objective],
      campaigns: campaignSummaries,
      spend: sum(rows, (r) => r.spend),
      metrics: computeMetrics(rows),
    });
  }

  return groups.sort((a, b) => b.spend - a.spend);
}
