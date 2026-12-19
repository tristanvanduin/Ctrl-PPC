// Wat de website-analyse uit de database nodig heeft (alleen SELECTs, 0 Google-operaties): de eindadressen, de
// kosten per landingspagina, het duurste Shopping-product met zijn feedprijs, de klantkenmerken (webshop, conversietype)
// en de opgegeven website en concurrenten (klantfeiten van soort `website` en `concurrent`, migratie 144; zonder 144
// bestaan die soorten niet en is de lijst leeg). Sinds 18 december 2026 ook de kosten per apparaat (het scherm dat weegt
// in #3 en #4), de valuta van het account (de markt waarin de renderer de site opent) en de drie producten met de meeste
// kosten (de keuze van de PDP).
//
// Schaal (AGENTS.md): dit draait één keer per website-meting van één klant (hoogstens eens per 30 dagen per klant, via de
// Second Opinion), met tien begrensde SELECTs (de twee nieuwe: hoogstens 200 apparaatrijen en 5 accountrijen). Bij 2000
// accounts is dat gemiddeld ~67 metingen per dag, ~670 kleine query's: ver onder de grens van Supabase. Wat eerst knelt
// is de renderer (één browser per meting, AUDIT_BUDGET_MS per meting), niet deze lezing.

import type { SupabaseClient } from "@supabase/supabase-js";
import { afgeslotenMaandenTerugStart, alleRijen, laatsteAfgeslotenMaandStart } from "@/lib/analysis/db-veilig";
import { kiesStartpaginas, type CampagneKostenRij, type CreatieKostenRij, type EindadresRij, type Startkeuze } from "./paginakeuze";
import { FEEDPRIJZEN_MAX, type KlantKenmerken } from "./types";
import { FEEDPRIJZEN_MIN } from "./controles";
import { MAX_CONCURRENTEN } from "./usp-vergelijk";
import { marktVan } from "./signalen";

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
  const [feiten, eind, creaties13, campagnes13, producten, feed, acties, metadata, apparaten, account, actieMaand] = await Promise.all([
    leesWebsiteFeiten(supabase, clientId),
    alleRijen<EindadresRij>((a, b) => supabase.from("google_ads_ad_meta").select("final_url, status, campaign_name").eq("client_id", clientId).order("ad_id").range(a, b), "google_ads_ad_meta", { max: 20_000 }),
    alleRijen<CreatieKostenRij & { month: string }>((a, b) => supabase.from("ads_creative_performance").select("final_urls, cost, month, campaign_name").eq("client_id", clientId).gte("month", van13).order("id").range(a, b), "ads_creative_performance", { max: 50_000 }),
    alleRijen<CampagneKostenRij>((a, b) => supabase.from("ads_campaign_monthly").select("campaign_name, cost").eq("client_id", clientId).gte("month", van13).order("id").range(a, b), "ads_campaign_monthly", { max: 20_000 }),
    alleRijen<{ product_id: string | null; product_title: string | null; cost: number | null }>((a, b) => supabase.from("ads_product_performance_monthly").select("product_id, product_title, cost").eq("client_id", clientId).gte("month", van).lte("month", tot).order("id").range(a, b), "ads_product_performance_monthly", { max: 50_000 }),
    // Review ronde 12: gepagineerd op de unieke sleutel (zoals de Second Opinion, evaluator.ts); met .limit kapte PostgREST
    // stil af op 1.000 rijen en kreeg #8 verzonnen aantallen en een verkeerde mediaan. Afgekapt of een leesfout: geen feedprijzen.
    alleRijen<{ item_id: string; title: string | null; price: number | null; currency_code?: string | null; issues?: string | null; impressions?: number | null }>((a, b) => supabase.from("ads_shopping_products").select("item_id, title, price, currency_code, issues, impressions").eq("client_id", clientId).order("item_id").order("feed_label").order("merchant_center_id").range(a, b), "ads_shopping_products", { max: FEEDPRIJZEN_MAX })
      .catch((e: unknown) => { console.warn(`[website] ${clientId}: feed niet gelezen (${e instanceof Error ? e.message : String(e)})`); return { rijen: [], afgekapt: false, fout: true }; }),
    supabase.from("ads_conversion_actions").select("conversion_action_id, name, category, type, status, include_in_conversions_metric").eq("client_id", clientId).limit(1000),
    supabase.from("ads_campaign_metadata").select("campaign_name, serving_status, primary_status").eq("client_id", clientId).limit(5000),
    // De kosten per apparaat (accountniveau, de laatste drie afgesloten maanden): het scherm dat weegt in #3 en #4.
    supabase.from("ads_device_performance_monthly").select("device, cost").eq("client_id", clientId).eq("level", "account").gte("month", van).lte("month", tot).limit(200),
    // De valuta van het account: de markt waarin de renderer de site opent.
    supabase.from("accounts").select("currency").eq("client_id", clientId).limit(5),
    // De conversiewaarde per actie (drie afgesloten maanden): welk deel via de telefoon komt (jury 19 december 2026).
    alleRijen<{ conversion_action_id: string | null; conversion_action_name: string | null; conversions_value: number | string | null }>((a, b) => supabase.from("ads_conversion_action_monthly").select("conversion_action_id, conversion_action_name, conversions_value").eq("client_id", clientId).gte("month", van).lte("month", tot).order("id").range(a, b), "ads_conversion_action_monthly", { max: 20_000 }),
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
  const opKosten = [...kostenPerProduct.entries()].filter(([, v]) => v.kosten > 0).sort((a, b) => b[1].kosten - a[1].kosten || a[0].localeCompare(b[0]));
  const duurste = opKosten[0];
  const feedRijen = feed.rijen;
  if (feed.afgekapt) console.warn(`[website] ${clientId}: feed afgekapt op ${FEEDPRIJZEN_MAX} rijen; geen feedprijzen voor #8`);
  const feedVan = (id: string) => feedRijen.find((r) => r.item_id === id || r.item_id?.toLowerCase() === id.toLowerCase());
  const feedItem = duurste ? feedVan(duurste[0]) : undefined;
  // De drie producten met de meeste kosten (jury 18 december 2026: de gemeten PDP hoort bij een van deze).
  const topProducten = opKosten.slice(0, 3).map(([id, v]) => {
    const r = feedVan(id);
    return {
      titel: r?.title ?? v.titel ?? "", id: r?.item_id ?? id, prijs: r?.price != null ? Number(r.price) : null,
      valuta: r?.currency_code ? String(r.currency_code).toUpperCase() : null, prijsProbleem: /price/i.test(String(r?.issues ?? "")),
    };
  }).filter((p) => p.titel);
  const apparaatRijen = (apparaten.error ? [] : apparaten.data ?? []) as Array<{ device: string | null; cost: number | null }>;
  const kostenTotaal = apparaatRijen.reduce((t, r) => t + Math.max(0, Number(r.cost) || 0), 0);
  const kostenVan = (device: string) => apparaatRijen.filter((r) => String(r.device ?? "").toUpperCase() === device).reduce((t, r) => t + Math.max(0, Number(r.cost) || 0), 0);
  const kostenMobiel = kostenVan("MOBILE");
  const kostenDesktop = kostenVan("DESKTOP");
  const valuta = ((account.error ? [] : account.data ?? []) as Array<{ currency: string | null }>).map((r) => r.currency).find((c) => !!c) ?? feedItem?.currency_code ?? null;

  const actieRijen = (acties.error ? [] : acties.data ?? []) as Array<{ conversion_action_id?: string | null; name?: string | null; category: string | null; type?: string | null; status: string | null; include_in_conversions_metric?: boolean | null }>;
  const telefoonAandeel = actieMaand.afgekapt ? null : telefoonAandeelUit(actieRijen, actieMaand.rijen);
  const categorieen = actieRijen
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
      mobielAandeel: kostenTotaal > 0 ? Math.round((kostenMobiel / kostenTotaal) * 1000) / 1000 : null,
      desktopAandeel: kostenTotaal > 0 ? Math.round((kostenDesktop / kostenTotaal) * 1000) / 1000 : null,
      aandeelVenster: kostenTotaal > 0 ? maandBereikKort(van, tot) : null,
      markt: marktVan({ valuta, domein: start.hoofddomein }),
      ...(topProducten.length > 0 ? { topProducten } : {}),
      feedPrijzen: feed.afgekapt ? null : feedPrijzenUit(feedRijen),
      telefoonAandeel,
    },
    duursteProduct: feedItem?.title ?? duurste?.[1].titel ?? null,
  };
}

/**
 * De feedprijzen voor de drempel van gratis verzending (#8): die van de producten met vertoningen in de metingsperiode van
 * de feed (de laatste 30 dagen), en met minder dan FEEDPRIJZEN_MIN zulke producten de hele feed. Oplopend, hoogstens
 * FEEDPRIJZEN_MAX (daarboven null: een deel is geen mediaan); null zonder genoeg prijzen. Puur.
 */
export function feedPrijzenUit(rijen: ReadonlyArray<{ price: number | string | null; currency_code?: string | null; impressions?: number | string | null }>): KlantKenmerken["feedPrijzen"] {
  const metPrijs = rijen.filter((r) => Number(r.price) > 0);
  const geadverteerd = metPrijs.filter((r) => Number(r.impressions) > 0);
  const bron = geadverteerd.length >= FEEDPRIJZEN_MIN ? "geadverteerd" : "feed";
  const gekozen = bron === "geadverteerd" ? geadverteerd : metPrijs;
  if (gekozen.length < FEEDPRIJZEN_MIN) return null;
  // Review ronde 12: boven het plafond niet de goedkoopste houden (dan lag de mediaan te laag), maar niet gemeten.
  if (gekozen.length > FEEDPRIJZEN_MAX) return null;
  const prijzen = gekozen.map((r) => Number(r.price)).sort((a, b) => a - b);
  const valuta = gekozen.map((r) => String(r.currency_code ?? "").toUpperCase()).find((c) => /^[A-Z]{3}$/.test(c)) ?? null;
  return { prijzen, bron, valuta };
}

/** Een belactie of een geïmporteerde telefonische verkoop, op type, categorie of naam. */
const TELEFOON_TYPE = /^(AD_CALL|WEBSITE_CALL|UPLOAD_CALLS|CLICK_TO_CALL|STORE_CALL|CALL_FROM_ADS|GOOGLE_HOSTED_CALL)$/i;
const TELEFOON_NAAM = /\b(phone|calls?|telefo\w*|bel(len|actie|verkoop)?|callrail)\b/i;

/**
 * Het deel van de conversiewaarde in de conversiekolom dat via de telefoon komt, of null zonder waarde. Alleen acties die in
 * de kolom tellen (include_in_conversions_metric niet false). Puur.
 */
export function telefoonAandeelUit(
  acties: ReadonlyArray<{ conversion_action_id?: string | null; name?: string | null; category?: string | null; type?: string | null; include_in_conversions_metric?: boolean | null }>,
  maanden: ReadonlyArray<{ conversion_action_id: string | null; conversion_action_name: string | null; conversions_value: number | string | null }>,
): number | null {
  const perId = new Map(acties.filter((a) => a.conversion_action_id).map((a) => [String(a.conversion_action_id), a]));
  let totaal = 0;
  let telefoon = 0;
  for (const r of maanden) {
    const w = Number(r.conversions_value) || 0;
    if (!(w > 0)) continue;
    const a = r.conversion_action_id ? perId.get(String(r.conversion_action_id)) : undefined;
    if (a && a.include_in_conversions_metric === false) continue;
    totaal += w;
    const naam = a?.name ?? r.conversion_action_name ?? "";
    if (TELEFOON_TYPE.test(String(a?.type ?? "")) || String(a?.category ?? "").toUpperCase() === "PHONE_CALL_LEAD" || TELEFOON_NAAM.test(naam)) telefoon += w;
  }
  return totaal > 0 ? Math.round((telefoon / totaal) * 1000) / 1000 : null;
}

/** "sep t/m nov 2026" (of "dec 2025 t/m feb 2026") voor twee maandbegins ("2026-09-01", "2026-11-01"). Puur. */
export function maandBereikKort(van: string, tot: string): string {
  const M = ["jan", "feb", "mrt", "apr", "mei", "jun", "jul", "aug", "sep", "okt", "nov", "dec"];
  const m = (d: string) => M[Number(d.slice(5, 7)) - 1] ?? d.slice(0, 7);
  return van.slice(0, 4) === tot.slice(0, 4) ? `${m(van)} t/m ${m(tot)} ${tot.slice(0, 4)}` : `${m(van)} ${van.slice(0, 4)} t/m ${m(tot)} ${tot.slice(0, 4)}`;
}
