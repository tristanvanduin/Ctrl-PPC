// Wat de website-analyse uit de database nodig heeft (alleen SELECTs, 0 Google-operaties): de eindadressen, de
// kosten per landingspagina, het duurste Shopping-product met zijn feedprijs, de klantkenmerken (webshop, conversietype)
// en de opgegeven website en concurrenten (klantfeiten van soort `website` en `concurrent`, migratie 144; zonder 144
// bestaan die soorten niet en is de lijst leeg).

import type { SupabaseClient } from "@supabase/supabase-js";
import { afgeslotenMaandenTerugStart, alleRijen, laatsteAfgeslotenMaandStart } from "@/lib/analysis/db-veilig";
import { kiesStartpaginas, type CampagneKostenRij, type CreatieKostenRij, type EindadresRij, type Startkeuze } from "./paginakeuze";
import type { KlantKenmerken } from "./types";
import { MAX_CONCURRENTEN } from "./usp-vergelijk";

/** De klantfeiten die alleen de website-analyse leest; nooit op het feitenblad of in een prompt. */
export const WEBSITE_KLANTFEIT_SOORTEN = ["website", "concurrent"] as const;

export interface WebsiteInvoer {
  start: Startkeuze;
  /** De opgegeven website en concurrenten (klantfeiten), voor resultaat.opgegeven. */
  opgegeven?: { website: string | null; concurrenten: string[] };
  concurrentUrls: string[];
  kenmerken: KlantKenmerken;
  duursteProduct: string | null;
}

function urlUitWaarde(w: unknown): string | null {
  if (w && typeof w === "object" && typeof (w as { url?: unknown }).url === "string") return (w as { url: string }).url.trim() || null;
  return null;
}

/** De opgegeven website en concurrenten (open klantfeiten). Een leesfout of ontbrekende soort: niets. */
export async function leesWebsiteFeiten(supabase: SupabaseClient, clientId: string): Promise<{ website: string | null; concurrenten: string[] }> {
  return (await leesWebsiteFeitenOfNull(supabase, clientId)) ?? { website: null, concurrenten: [] };
}

/** Als leesWebsiteFeiten, maar null bij een leesfout: "niet te lezen" is iets anders dan "niets opgegeven". */
export async function leesWebsiteFeitenOfNull(supabase: SupabaseClient, clientId: string): Promise<{ website: string | null; concurrenten: string[] } | null> {
  const { data, error } = await supabase.from("klantfeiten")
    .select("soort, sleutel, waarde")
    .eq("client_id", clientId)
    .in("soort", [...WEBSITE_KLANTFEIT_SOORTEN])
    .is("geldig_tot", null)
    .order("soort").order("sleutel")
    .limit(10);
  if (error || !Array.isArray(data)) return null;
  const rijen = data as Array<{ soort: string; sleutel: string; waarde: unknown }>;
  const website = rijen.filter((r) => r.soort === "website").map((r) => urlUitWaarde(r.waarde)).find((u) => !!u) ?? null;
  const concurrenten = rijen.filter((r) => r.soort === "concurrent").map((r) => urlUitWaarde(r.waarde)).filter((u): u is string => !!u).slice(0, MAX_CONCURRENTEN);
  return { website, concurrenten };
}

export async function laadWebsiteInvoer(supabase: SupabaseClient, clientId: string): Promise<WebsiteInvoer> {
  const van = afgeslotenMaandenTerugStart(2);
  const tot = laatsteAfgeslotenMaandStart();
  // Het hoofddomein volgt de kosten van de laatste 13 maanden (12 afgesloten maanden en de lopende), niet het aantal
  // advertenties: dat telde campagnes mee die al jaren gestopt zijn (jury 17 december 2026). Met 12 terug waren het er 14
  // (review 17 december 2026).
  const van13 = afgeslotenMaandenTerugStart(11);
  const [feiten, eind, creaties13, campagnes13, producten, feed, acties, metadata] = await Promise.all([
    leesWebsiteFeiten(supabase, clientId),
    alleRijen<EindadresRij>((a, b) => supabase.from("google_ads_ad_meta").select("final_url, status, campaign_name").eq("client_id", clientId).order("ad_id").range(a, b), "google_ads_ad_meta", { max: 20_000 }),
    alleRijen<CreatieKostenRij & { month: string }>((a, b) => supabase.from("ads_creative_performance").select("final_urls, cost, month, campaign_name").eq("client_id", clientId).gte("month", van13).order("id").range(a, b), "ads_creative_performance", { max: 50_000 }),
    alleRijen<CampagneKostenRij>((a, b) => supabase.from("ads_campaign_monthly").select("campaign_name, cost").eq("client_id", clientId).gte("month", van13).order("id").range(a, b), "ads_campaign_monthly", { max: 20_000 }),
    alleRijen<{ product_id: string | null; product_title: string | null; cost: number | null }>((a, b) => supabase.from("ads_product_performance_monthly").select("product_id, product_title, cost").eq("client_id", clientId).gte("month", van).lte("month", tot).order("id").range(a, b), "ads_product_performance_monthly", { max: 50_000 }),
    supabase.from("ads_shopping_products").select("item_id, title, price, currency_code, issues").eq("client_id", clientId).limit(50_000),
    supabase.from("ads_conversion_actions").select("category, status").eq("client_id", clientId).limit(1000),
    supabase.from("ads_campaign_metadata").select("campaign_name, serving_status, primary_status").eq("client_id", clientId).limit(5000),
  ]);
  if (creaties13.afgekapt) console.warn(`[website] ${clientId}: creaties van 13 maanden afgekapt op 50.000 rijen; het hoofddomein rust op een deel`);
  const creaties = creaties13.rijen.filter((r) => String(r.month).slice(0, 10) >= van && String(r.month).slice(0, 10) <= tot);
  // De campagnes die nu lopen (de metadata is de stand van de laatste sync); een leesfout of lege tabel: geen filter.
  const metaRijen = (metadata.error ? [] : metadata.data ?? []) as Array<{ campaign_name: string | null; serving_status: string | null; primary_status: string | null }>;
  const actieveCampagnes = new Set(metaRijen
    .filter((r) => r.campaign_name && !/^(PAUSED|REMOVED|ENDED|NOT_ELIGIBLE)$/i.test(String(r.primary_status ?? "")) && !/^(NONE|REMOVED|ENDED|SUSPENDED)$/i.test(String(r.serving_status ?? "")))
    .map((r) => r.campaign_name as string));
  const start = kiesStartpaginas({ website: feiten.website, eindadressen: eind.rijen, creaties, domeinKosten: creaties13.rijen, campagneKosten: campagnes13.rijen, actieveCampagnes });

  const kostenPerProduct = new Map<string, { titel: string | null; kosten: number }>();
  for (const p of producten.rijen) {
    const k = p.product_id ?? p.product_title ?? "";
    if (!k) continue;
    const oud = kostenPerProduct.get(k) ?? { titel: p.product_title, kosten: 0 };
    kostenPerProduct.set(k, { titel: oud.titel ?? p.product_title, kosten: oud.kosten + (Number(p.cost) || 0) });
  }
  const duurste = [...kostenPerProduct.entries()].sort((a, b) => b[1].kosten - a[1].kosten)[0];
  const feedRijen = (feed.error ? [] : (feed.data ?? [])) as Array<{ item_id: string; title: string | null; price: number | null; currency_code?: string | null; issues?: string | null }>;
  const feedItem = duurste ? feedRijen.find((r) => r.item_id === duurste[0] || r.item_id?.toLowerCase() === duurste[0].toLowerCase()) : undefined;

  const categorieen = ((acties.error ? [] : acties.data ?? []) as Array<{ category: string | null; status: string | null }>)
    .filter((a) => String(a.status ?? "").toUpperCase() === "ENABLED").map((a) => String(a.category ?? "").toUpperCase());
  const aankoop = categorieen.some((c) => c === "PURCHASE" || c === "ADD_TO_CART" || c === "BEGIN_CHECKOUT");
  const lead = categorieen.some((c) => /LEAD|CONTACT|PHONE_CALL|SUBMIT_LEAD_FORM|BOOK_APPOINTMENT|REQUEST_QUOTE|SIGNUP/.test(c));
  const webshop = feedRijen.length > 0 || aankoop;
  return {
    start,
    opgegeven: feiten,
    concurrentUrls: feiten.concurrenten,
    kenmerken: {
      webshop,
      conversie: aankoop ? "transactie" : lead ? "lead" : webshop ? "transactie" : "onbekend",
      feedPrijs: feedItem?.price != null ? Number(feedItem.price) : null,
      feedValuta: feedItem?.currency_code ? String(feedItem.currency_code).toUpperCase() : null,
      feedTitel: feedItem?.title ?? null,
      feedId: feedItem?.item_id ?? null,
      feedPrijsProbleem: /price/i.test(String(feedItem?.issues ?? "")),
    },
    duursteProduct: feedItem?.title ?? duurste?.[1].titel ?? null,
  };
}
