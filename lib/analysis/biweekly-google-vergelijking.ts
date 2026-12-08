// Het feitenblok van de Google-biweekly (account tegen doel, MoM en sectorlabels), met de queries
// die het voeden.
//
// Uit de route gehaald zodat een test hem met nep-rijen kan draaien. De sectorlabels voor Search en
// Shopping hangen aan drie dingen die in de route zaten: dat ads_campaign_monthly campaign_id,
// campaign_type en de klik- en vertoningscijfers meelevert, dat het venster de laatste afgesloten
// maand bevat, en dat ads_campaign_metadata erbij komt (bij echte klanten staat het type alleen
// daar). Een tekstcontrole op de route zag een select zonder campaign_type of een te kort venster
// niet; deze functies draaien in __biweekly_vergelijking_test.ts op een nep-Supabase die de select
// en de filters echt toepast.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AccountType } from "../prompts/sop-prompts";
import { campagneTypeRijen, computeComparisonFacts, formatComparisonFacts } from "./comparison-facts";
import { haalSectorBenchmarkRijen } from "./expert-layers";

/** De campagnemaanden van het venster: ook de bron van de campagnetabel in de prompt. */
export function haalGoogleCampagneMaanden(supabase: SupabaseClient, clientId: string, periodStart: string) {
  return supabase.from("ads_campaign_monthly").select("*").eq("client_id", clientId).gte("month", periodStart).order("month");
}

/** Het campagnetype per campaign_id: bij echte klanten is het type op de maandrij leeg. */
export function haalGoogleCampagneTypen(supabase: SupabaseClient, clientId: string) {
  return supabase.from("ads_campaign_metadata").select("campaign_id, campaign_type").eq("client_id", clientId);
}

type AccountMaand = {
  month: string; impressions: number; clicks: number; cost: number; conversions: number;
  conversions_value: number; ctr: number; avg_cpc: number; conversion_rate: number;
  cost_per_conversion: number; roas?: number;
};

export async function bouwBiweeklyVergelijking(opts: {
  supabase: SupabaseClient;
  clientId: string;
  accountType: AccountType | string;
  accountData: ReadonlyArray<Record<string, unknown>>;
  campagneMaanden: ReadonlyArray<Record<string, unknown>> | null;
  campagneMetadata: ReadonlyArray<Record<string, unknown>> | null;
  monthlyTargets: Parameters<typeof computeComparisonFacts>[0]["monthlyTargets"];
  doelen: { roas?: number | null; cpa?: number | null };
  now: Date;
}): Promise<{ tekst: string; afgeslotenMaand: string; aantalSectorlabels: number }> {
  const { supabase, clientId, accountType, now } = opts;
  const currentMonth = now.getMonth() + 1;
  const lastMonth = currentMonth === 1 ? 12 : currentMonth - 1;
  // Dezelfde sector en rijen als de benchmarktabel van de verrijking, die in dezelfde prompt staat.
  const { rijen } = await haalSectorBenchmarkRijen(supabase, accountType, clientId);
  const facts = computeComparisonFacts({
    accountData: opts.accountData as unknown as AccountMaand[],
    monthlyTargets: opts.monthlyTargets,
    kpiTargets: { roasTarget: opts.doelen.roas ?? 0, cpaTarget: opts.doelen.cpa ?? 0 },
    sectorBenchmarks: rijen,
    lastCompleteMonth: lastMonth,
    // Zonder dit bleven ctr_search, ctr_shopping en avg_cpc_* altijd "niet beoordeeld".
    campaignTypeData: campagneTypeRijen(opts.campagneMaanden ?? [], opts.campagneMetadata ?? []),
    accountType: accountType as AccountType,
  });
  // De maandnaam van het blok expliciet meegeven: dit gaat over de laatste AFGESLOTEN maand,
  // terwijl de bi-weekly over de lopende maand gaat. Maand ÉN jaar uit dezelfde klok (`now`,
  // waar lastMonth ook uit komt): het jaar kwam eerst uit today() (Amsterdam) naast de maand uit
  // de serverklok, wat in het uur rond de jaarwisseling een niet-bestaande maand opleverde
  // ("2027-11") -- precies in het blok waarvan de promptregel eist dat de periode letterlijk
  // wordt overgenomen.
  const afgeslotenMaand = `${lastMonth === 12 ? now.getFullYear() - 1 : now.getFullYear()}-${String(lastMonth).padStart(2, "0")}`;
  // aantalSectorlabels: telt mee in bepaalNormBron (sop-prompts.ts), één norm per analyse.
  return {
    tekst: formatComparisonFacts(facts, `${afgeslotenMaand} (de laatste afgesloten maand)`),
    afgeslotenMaand,
    aantalSectorlabels: facts.benchmarkLabels.length,
  };
}
