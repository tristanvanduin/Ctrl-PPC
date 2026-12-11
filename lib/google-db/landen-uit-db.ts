// De landgegevens van een Google-klant voor het dashboard (landfilter, kaart, campagne -> land). Altijd al
// uit de database (ads_campaign_country_monthly, ads_country_monthly, met ads_geo_performance_monthly en de
// campagnenamen als terugval); uit app/api/google-ads/client-data/route.ts gehaald toen die route op
// 10 december 2026 helemaal naar de database ging (lib/google-db/client-data-uit-db.ts). Sinds 11 december 2026 op het
// klant-id, niet meer op het klantnummer (gads-<nummer>): bij een gedeeld account wijst het nummer geen klant aan.

import type { SupabaseClient } from "@supabase/supabase-js";
import { today, addDays } from "@/lib/reporting-date";
import { logger } from "@/lib/logger";

export async function leesLandData(sb: SupabaseClient | null, clientId: string, campagneNamen: readonly string[]) {
    // ── Country data from pre-aggregated Supabase tables (with fallbacks) ──
    const campaignCountryMap: Record<string, string> = {};
    /** Per campaign: all countries with their spend share (e.g., { "NL": 0.8, "BE": 0.2 }) */
    const campaignCountryShares: Record<string, Record<string, number>> = {};
    let detectedCountries: string[] = [];
    let countryMonthlyData: Array<{
      countryCode: string; month: string;
      impressions: number; clicks: number; cost: number;
      conversions: number; conversionsValue: number;
      ctr: number; avgCpc: number; costPerConversion: number;
      conversionRate: number; roas: number;
      campaignCount: number; spendShare: number;
    }> = [];
    if (sb) {
      try {
        const sixMonthsAgo = addDays(today(), -180);

        // Try pre-aggregated country tables first
        const [{ data: dominantData }, { data: cmData }] = await Promise.all([
          sb.from("ads_campaign_country_monthly")
            .select("campaign_name, country_code, cost")
            .eq("client_id", clientId)
            .gte("month", sixMonthsAgo)
            .gt("cost", 0),
          sb.from("ads_country_monthly")
            .select("country_code, month, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate, roas, campaign_count, spend_share")
            .eq("client_id", clientId)
            .order("month", { ascending: true }),
        ]);

        // Helper: build campaignCountryMap + campaignCountryShares from rows
        function buildCountryMaps(rows: Array<{ campaign_name: unknown; country_code: unknown; cost: unknown }>) {
          const campSpend = new Map<string, Map<string, number>>();
          for (const row of rows) {
            const camp = row.campaign_name as string;
            const cc = (row.country_code as string ?? "").toUpperCase();
            if (!camp || !cc) continue;
            if (!campSpend.has(camp)) campSpend.set(camp, new Map());
            const cm = campSpend.get(camp)!;
            cm.set(cc, (cm.get(cc) ?? 0) + Number(row.cost ?? 0));
          }
          for (const [camp, cm] of campSpend) {
            const totalSpend = Array.from(cm.values()).reduce((s, v) => s + v, 0);
            let maxCode = "";
            let maxSpend = 0;
            const shares: Record<string, number> = {};
            for (const [cc, spend] of cm) {
              shares[cc] = totalSpend > 0 ? parseFloat((spend / totalSpend).toFixed(4)) : 0;
              if (spend > maxSpend) { maxCode = cc; maxSpend = spend; }
            }
            if (maxCode) campaignCountryMap[camp] = maxCode;
            campaignCountryShares[camp] = shares;
          }
        }

        // Build from pre-aggregated data
        if (dominantData && dominantData.length > 0) {
          buildCountryMaps(dominantData);
        }

        // Fallback: if pre-aggregated tables are empty, try raw geo data
        if (Object.keys(campaignCountryMap).length === 0) {
          const { data: geoData } = await sb
            .from("ads_geo_performance_monthly")
            .select("campaign_name, country_code, cost")
            .eq("client_id", clientId)
            .gte("month", sixMonthsAgo)
            .gt("cost", 0);

          if (geoData && geoData.length > 0) {
            buildCountryMaps(geoData);
          }
        }

        // Debug: log what data was found
        logger.info(`[country-data] client=${clientId} dominantRows=${dominantData?.length ?? 0} countryMonthlyRows=${cmData?.length ?? 0} campaignCountryMapSize=${Object.keys(campaignCountryMap).length}`);

        // Build country monthly data + detected countries
        if (cmData && cmData.length > 0) {
          countryMonthlyData = cmData.map((r) => ({
            countryCode: r.country_code as string,
            month: r.month as string,
            impressions: Number(r.impressions ?? 0),
            clicks: Number(r.clicks ?? 0),
            cost: Number(r.cost ?? 0),
            conversions: Number(r.conversions ?? 0),
            conversionsValue: Number(r.conversions_value ?? 0),
            ctr: Number(r.ctr ?? 0),
            avgCpc: Number(r.avg_cpc ?? 0),
            costPerConversion: Number(r.cost_per_conversion ?? 0),
            conversionRate: Number(r.conversion_rate ?? 0),
            roas: Number(r.roas ?? 0),
            campaignCount: Number(r.campaign_count ?? 0),
            spendShare: Number(r.spend_share ?? 0),
          }));

          const countryTotals = new Map<string, number>();
          for (const r of countryMonthlyData) {
            countryTotals.set(r.countryCode, (countryTotals.get(r.countryCode) ?? 0) + r.cost);
          }
          detectedCountries = Array.from(countryTotals.entries())
            .filter(([, spend]) => spend > 0)
            .sort((a, b) => b[1] - a[1])
            .map(([cc]) => cc);
        }

        // Final fallback for detectedCountries: derive from campaignCountryMap
        if (detectedCountries.length === 0 && Object.keys(campaignCountryMap).length > 0) {
          const countryTotals = new Map<string, number>();
          for (const cc of Object.values(campaignCountryMap)) {
            countryTotals.set(cc, (countryTotals.get(cc) ?? 0) + 1);
          }
          detectedCountries = Array.from(countryTotals.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([cc]) => cc);
        }
      } catch { /* country data optional */ }
    }

    // Last resort: detect countries from campaign names if still empty
    if (detectedCountries.length === 0) {
      const { detectCountriesFromCampaigns } = await import("@/lib/countries");
      const allCampaignNames = [...campagneNamen];
      const fromNames = detectCountriesFromCampaigns(allCampaignNames);
      if (fromNames.length > 0) {
        detectedCountries = fromNames;
        // Also build campaignCountryMap from names if still empty
        if (Object.keys(campaignCountryMap).length === 0) {
          const { detectCountryFromName } = await import("@/lib/countries");
          for (const name of new Set(allCampaignNames)) {
            const cc = detectCountryFromName(name);
            if (cc) {
              campaignCountryMap[name] = cc;
              campaignCountryShares[name] = { [cc]: 1 };
            }
          }
        }
      }
    }

  return { campaignCountryMap, campaignCountryShares, detectedCountries, countryMonthlyData };
}
