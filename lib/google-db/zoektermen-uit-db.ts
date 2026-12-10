// De invoer van de zoektermanalyse (POST /api/analysis/search-terms) uit de database, niet live (10 december 2026).
// De route las per run 11-12 Google-operaties: alle zoektermen, producten, de structuur (4), zoekwoorden,
// locatietargeting (2) en advertentieteksten. Alles staat in de tabellen van de nachtsync:
//   zoektermen          ads_search_terms_monthly (maandkorrel: de maanden van de laatste 30 dagen, dertigDagenMaanden)
//   producten           ads_product_performance_monthly (zelfde maanden)
//   structuur           zie accountStructuurUitDb (lib/google-db/client-data-uit-db.ts)
//   zoekwoorden         ads_keyword_inventaris (zoekwoord, advertentiegroep en campagne ingeschakeld, zoals live)
//   advertentieteksten  ads_creative_performance (responsieve zoekadvertenties, de nieuwste maand per advertentie)
//   landen              ads_geo_performance_monthly: de landen waar een campagne KOSTEN had. Dat is niet hetzelfde als
//                       de ingestelde locatietargeting (die staat niet in de database); de prompt noemt het daarom
//                       "landen met kosten", en de productcontext leest er de doellanden uit zoals hij dat deed.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { SearchTermWithClicks, AdGroupKeyword, AdGroupAdCopy, CampaignLocationTarget } from "@/lib/api/google-ads";
import { alleRijen } from "@/lib/analysis/db-veilig";
import { logger } from "@/lib/logger";
import { today } from "@/lib/reporting-date";
import { dertigDagenMaanden } from "./client-data-uit-db";

export interface DbZoektermRij { search_term: string; campaign_name: string | null; ad_group_name: string | null; impressions: number | string; clicks: number | string; cost: number | string; conversions: number | string; conversions_value: number | string; term_status: string | null }
export interface DbZoekwoordRij { campaign_name: string | null; ad_group_name: string | null; keyword_text: string | null; match_type: string | null }
export interface DbAdvertentieRij { ad_id: string; campaign_name: string | null; ad_group_name: string | null; month: string; headlines: unknown; descriptions: unknown; final_urls: unknown }
export interface DbGeoRij { campaign_name: string | null; country_code: string | null; cost: number | string }

const getal = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/** Zoektermen met minstens één klik, opgeteld per term, campagne en advertentiegroep; de 5.000 duurste (zoals live). */
export function zoektermenUitDb(rows: readonly DbZoektermRij[]): SearchTermWithClicks[] {
  const per = new Map<string, SearchTermWithClicks>();
  for (const r of rows) {
    const k = `${r.search_term}|${r.campaign_name ?? ""}|${r.ad_group_name ?? ""}`;
    const t = per.get(k) ?? { searchTerm: r.search_term, campaignName: r.campaign_name ?? "", adGroupName: r.ad_group_name ?? "", impressions: 0, clicks: 0, cost: 0, conversions: 0, conversionsValue: 0, status: r.term_status ?? "" };
    t.impressions += getal(r.impressions); t.clicks += getal(r.clicks); t.cost += getal(r.cost);
    t.conversions += getal(r.conversions); t.conversionsValue += getal(r.conversions_value);
    per.set(k, t);
  }
  return [...per.values()].filter((t) => t.clicks >= 1).sort((a, b) => b.cost - a.cost).slice(0, 5000);
}

export function zoekwoordenUitDb(rows: readonly DbZoekwoordRij[]): AdGroupKeyword[] {
  return rows.slice(0, 2000).map((r) => ({ campaignName: r.campaign_name ?? "", adGroupName: r.ad_group_name ?? "", keyword: r.keyword_text ?? "", matchType: r.match_type ?? "" }));
}

/** Een tekstlijst uit de opslag: een array, of een JSON-tekst met een array (zo schrijft de sync hem). */
export function tekstLijst(v: unknown): string[] {
  let w = v;
  for (let i = 0; i < 2 && typeof w === "string"; i++) {
    try { w = JSON.parse(w); } catch { return []; }
  }
  return Array.isArray(w) ? w.map((x) => (typeof x === "string" ? x : String((x as { text?: unknown })?.text ?? ""))).filter(Boolean) : [];
}

/** De nieuwste maand per advertentie, in de vorm van de live getter. */
export function advertentietekstenUitDb(rows: readonly DbAdvertentieRij[]): AdGroupAdCopy[] {
  const nieuwste = new Map<string, DbAdvertentieRij>();
  for (const r of rows) {
    const e = nieuwste.get(r.ad_id);
    if (!e || String(r.month) > String(e.month)) nieuwste.set(r.ad_id, r);
  }
  return [...nieuwste.values()].slice(0, 1000).map((r) => ({
    campaignName: r.campaign_name ?? "", adGroupName: r.ad_group_name ?? "",
    headlines: tekstLijst(r.headlines), descriptions: tekstLijst(r.descriptions), finalUrls: tekstLijst(r.final_urls),
  }));
}

const LANDNAAM: Record<string, string> = { NL: "Netherlands", BE: "Belgium", DE: "Germany", FR: "France" };

/** De landen met kosten per campagne, als "locatie" van het type COUNTRY (zie de kop: geen ingestelde targeting). */
export function landenMetKostenUitDb(rows: readonly DbGeoRij[]): CampaignLocationTarget[] {
  const per = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const cc = String(r.country_code ?? "").toUpperCase();
    if (!r.campaign_name || !cc || getal(r.cost) <= 0) continue;
    const m = per.get(r.campaign_name) ?? new Map<string, number>();
    m.set(cc, (m.get(cc) ?? 0) + getal(r.cost));
    per.set(r.campaign_name, m);
  }
  const uit: CampaignLocationTarget[] = [];
  for (const [campagne, landen] of per) {
    for (const [cc] of [...landen].sort((a, b) => b[1] - a[1])) {
      uit.push({ campaignName: campagne, locationName: LANDNAAM[cc] ?? cc, locationType: "COUNTRY" });
    }
  }
  return uit;
}

/** Alles wat de zoektermanalyse uit de database leest. Een leesfout gooit: de route geeft dan een rustige fout. */
export async function leesZoektermInvoerUitDb(sb: SupabaseClient, clientId: string, vandaag: string = today()) {
  const vanaf = dertigDagenMaanden(vandaag);
  const [termen, zoekwoorden, advertenties, geo] = await Promise.all([
    alleRijen<DbZoektermRij>((van, tot) => sb.from("ads_search_terms_monthly")
      .select("search_term, campaign_name, ad_group_name, impressions, clicks, cost, conversions, conversions_value, term_status")
      .eq("client_id", clientId).gte("month", vanaf).gte("clicks", 1).order("id").range(van, tot), "ads_search_terms_monthly", { max: 40_000 }),
    alleRijen<DbZoekwoordRij>((van, tot) => sb.from("ads_keyword_inventaris")
      .select("campaign_name, ad_group_name, keyword_text, match_type")
      .eq("client_id", clientId).eq("status", "ENABLED").eq("ad_group_status", "ENABLED").eq("campaign_status", "ENABLED")
      .order("ad_group_id").order("keyword_id").range(van, tot), "ads_keyword_inventaris", { max: 2000 }),
    alleRijen<DbAdvertentieRij>((van, tot) => sb.from("ads_creative_performance")
      .select("ad_id, campaign_name, ad_group_name, month, headlines, descriptions, final_urls")
      .eq("client_id", clientId).eq("ad_type", "RESPONSIVE_SEARCH_AD").gte("month", vanaf)
      .order("month", { ascending: false }).order("id").range(van, tot), "ads_creative_performance", { max: 5000 }),
    alleRijen<DbGeoRij>((van, tot) => sb.from("ads_geo_performance_monthly")
      .select("campaign_name, country_code, cost")
      .eq("client_id", clientId).gte("month", vanaf).gt("cost", 0).order("month").order("id").range(van, tot), "ads_geo_performance_monthly", { max: 20_000 }),
  ]);
  // Elke volgorde is uniek (id, of ad_group_id + keyword_id: de unieke sleutel van ads_keyword_inventaris), anders kan
  // PostgREST bij gelijke waarden tussen pagina's rijen dubbel geven of overslaan (review 444566d, punt 2). Afgekapt:
  // in de log, de analyse loopt door op wat er is.
  for (const [naam, r] of [["ads_search_terms_monthly", termen], ["ads_keyword_inventaris", zoekwoorden], ["ads_creative_performance", advertenties], ["ads_geo_performance_monthly", geo]] as const) {
    if (r.afgekapt) logger.warn(`[zoektermen-uit-db] ${naam} (${clientId}) afgekapt; de invoer is niet compleet`);
  }
  return {
    zoektermen: zoektermenUitDb(termen.rijen),
    zoekwoorden: zoekwoordenUitDb(zoekwoorden.rijen),
    advertenties: advertentietekstenUitDb(advertenties.rijen),
    landen: landenMetKostenUitDb(geo.rijen),
  };
}
