// RSA-sync mappers: de pure transformaties van de Google Ads API-respons naar de rijen voor
// google_ads_rsa_assets en google_ads_ad_meta (migratie 020). De API levert velden zowel in
// camelCase als snake_case (het bestaande sjabloon in google-ads.ts vangt beide); deze
// mappers doen hetzelfde en zijn los getest. De GAQL-functies zelf leven in google-ads.ts
// (de executor is intern) en roepen deze mappers aan.

export interface RsaAssetApiResult {
  month: string; // segments.month, "YYYY-MM-01"
  campaignName: string | null;
  adGroupName: string | null;
  adId: string;
  assetId: string;
  fieldType: "HEADLINE" | "DESCRIPTION";
  assetText: string;
  pinnedField: string | null; // UNSPECIFIED wordt null
  /** Zie rsaLabel: de bekende labels, NOT_APPLICABLE of UNKNOWN. */
  performanceLabel: RsaLabel;
  /** Wat Google gaf, ongewijzigd (null als het veld leeg was). */
  performanceLabelRuw: string | null;
  impressions: number;
  clicks: number;
  conversions: number;
  cost: number; // euro's
}

export interface AdMetaApiResult {
  adId: string;
  campaignName: string | null;
  adGroupName: string | null;
  adType: string | null;
  finalUrl: string | null; // de eerste uit final_urls, null bij leeg
  status: string | null;
  /**
   * Pakket 1 (migratie 135; 0 operaties, zelfde vraag): de beoordeling en de sterkte. ad_group_ad.policy_summary
   * .approval_status (APPROVED, APPROVED_LIMITED, AREA_OF_INTEREST_ONLY, DISAPPROVED) en .review_status,
   * ad_group_ad.primary_status (ELIGIBLE, LIMITED, NOT_ELIGIBLE, PAUSED, PENDING, REMOVED) met de redenen, en
   * ad_group_ad.ad_strength (EXCELLENT, GOOD, AVERAGE, POOR, PENDING, NO_ADS). Nagekeken in
   * https://developers.google.com/google-ads/api/fields/v23/ad_group_ad (ook in v26). Optioneel: oude nep-rijen.
   */
  approvalStatus?: string | null;
  reviewStatus?: string | null;
  primaryStatus?: string | null;
  primaryStatusReasons?: string[];
  adStrength?: string | null;
}

/** De kolommen van google_ads_ad_meta die migratie 135 toevoegt (zonder 135: weggelaten, lib/sync/kolom-terugval.ts). */
export const AD_META_KOLOMMEN_135: readonly string[] = ["approval_status", "review_status", "primary_status", "primary_status_reasons", "ad_strength"];

type ApiRow = Record<string, unknown>;

function field(obj: unknown, camel: string, snake: string): unknown {
  if (obj == null || typeof obj !== "object") return undefined;
  const record = obj as Record<string, unknown>;
  return record[camel] ?? record[snake];
}

function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function asNumber(value: unknown): number {
  const n = typeof value === "string" ? Number.parseFloat(value) : (value as number);
  return Number.isFinite(n) ? n : 0;
}

const KNOWN_LABELS = new Set(["BEST", "GOOD", "LOW", "LEARNING", "PENDING"]);

/** De waarden die google_ads_rsa_assets.performance_label mag hebben (CHECK, met NOT_APPLICABLE sinds migratie 134). */
export type RsaLabel = "BEST" | "GOOD" | "LOW" | "LEARNING" | "PENDING" | "NOT_APPLICABLE" | "UNKNOWN";

/**
 * Het prestatielabel van een RSA-asset (ad_group_ad_asset_view.performance_label, AssetPerformanceLabel v23).
 *
 * WAAROM (10 december 2026). Van 39.967 rijen in google_ads_rsa_assets stonden er 39.781 op UNKNOWN: de mapper zette
 * ELKE waarde buiten de vijf bekende op UNKNOWN, ook NOT_APPLICABLE, en wat Google werkelijk gaf was niet meer te zien.
 * De waarschijnlijke oorzaak staat in de release notes van v23: "The performance label enum is no longer returned for
 * Search and Display" (https://developers.google.com/google-ads/api/docs/release-notes). Nu:
 *   - de vijf bekende labels blijven;
 *   - NOT_APPLICABLE blijft NOT_APPLICABLE (Google geeft voor dit asset geen label), niet UNKNOWN;
 *   - leeg, UNSPECIFIED, UNKNOWN en een waarde die wij niet kennen worden UNKNOWN in performance_label (de kolom
 *     heeft een CHECK), en de ruwe waarde gaat ongewijzigd in performance_label_ruw (migratie 134), zodat een nieuwe
 *     enumwaarde zichtbaar blijft.
 * De lezers (lib/analysis/rsa-insights-facts.ts) behandelen alles buiten BEST/GOOD/LOW als "overig" en zeggen
 * erbij hoeveel van de vertoningen een label heeft.
 */
export function rsaLabel(ruw: unknown): { label: RsaLabel; ruw: string | null } {
  const w = typeof ruw === "string" ? ruw.trim().toUpperCase() : "";
  if (!w) return { label: "UNKNOWN", ruw: null };
  if (KNOWN_LABELS.has(w) || w === "NOT_APPLICABLE") return { label: w as RsaLabel, ruw: w };
  return { label: "UNKNOWN", ruw: w };
}

export function mapRsaAssetApiRow(row: ApiRow): RsaAssetApiResult | null {
  const view = (field(row, "adGroupAdAssetView", "ad_group_ad_asset_view") ?? {}) as ApiRow;
  const asset = (row.asset ?? {}) as ApiRow;
  const adGroupAd = (field(row, "adGroupAd", "ad_group_ad") ?? {}) as ApiRow;
  const ad = (adGroupAd.ad ?? {}) as ApiRow;
  const metrics = (row.metrics ?? {}) as ApiRow;
  const segments = (row.segments ?? {}) as ApiRow;

  const fieldTypeRaw = asString(field(view, "fieldType", "field_type"));
  if (fieldTypeRaw !== "HEADLINE" && fieldTypeRaw !== "DESCRIPTION") return null; // andere veldtypes doen niet mee

  const textAsset = (field(asset, "textAsset", "text_asset") ?? {}) as ApiRow;
  const assetText = asString(textAsset.text);
  const adId = asString(ad.id) ?? String(ad.id ?? "");
  const assetId = asString(asset.id) ?? String(asset.id ?? "");
  const month = asString(segments.month);
  if (!assetText || !adId || !assetId || !month) return null;

  const pinnedRaw = asString(field(view, "pinnedField", "pinned_field"));

  return {
    month,
    campaignName: asString((row.campaign as ApiRow | undefined)?.name),
    adGroupName: asString((field(row, "adGroup", "ad_group") as ApiRow | undefined)?.name),
    adId,
    assetId,
    fieldType: fieldTypeRaw,
    assetText,
    pinnedField: pinnedRaw && pinnedRaw !== "UNSPECIFIED" && pinnedRaw !== "UNKNOWN" ? pinnedRaw : null,
    performanceLabel: rsaLabel(field(view, "performanceLabel", "performance_label")).label,
    performanceLabelRuw: rsaLabel(field(view, "performanceLabel", "performance_label")).ruw,
    impressions: asNumber(metrics.impressions),
    clicks: asNumber(metrics.clicks),
    conversions: asNumber(metrics.conversions),
    cost: asNumber(field(metrics, "costMicros", "cost_micros")) / 1_000_000,
  };
}

export function mapAdMetaApiRow(row: ApiRow): AdMetaApiResult | null {
  const adGroupAd = (field(row, "adGroupAd", "ad_group_ad") ?? {}) as ApiRow;
  const ad = (adGroupAd.ad ?? {}) as ApiRow;
  const adId = asString(ad.id) ?? String(ad.id ?? "");
  if (!adId) return null;

  const finalUrls = field(ad, "finalUrls", "final_urls");
  const finalUrl = Array.isArray(finalUrls) && finalUrls.length > 0 ? asString(finalUrls[0]) : null;

  return {
    adId,
    campaignName: asString((row.campaign as ApiRow | undefined)?.name),
    adGroupName: asString((field(row, "adGroup", "ad_group") as ApiRow | undefined)?.name),
    adType: asString(ad.type),
    finalUrl,
    status: asString(adGroupAd.status),
    approvalStatus: asString(field(field(adGroupAd, "policySummary", "policy_summary"), "approvalStatus", "approval_status")),
    reviewStatus: asString(field(field(adGroupAd, "policySummary", "policy_summary"), "reviewStatus", "review_status")),
    primaryStatus: asString(field(adGroupAd, "primaryStatus", "primary_status")),
    primaryStatusReasons: (() => { const r = field(adGroupAd, "primaryStatusReasons", "primary_status_reasons"); return Array.isArray(r) ? r.map(String).filter(Boolean) : []; })(),
    adStrength: asString(field(adGroupAd, "adStrength", "ad_strength")),
  };
}

/** Welke ad-groepkoppeling wint als dezelfde ad in meer ad groups staat: actief vóór gepauzeerd. */
const STATUS_RANG: Record<string, number> = { ENABLED: 0, PAUSED: 1 };

/**
 * Eén rij per ad_id, voor google_ads_ad_meta (sleutel client_id, ad_id).
 *
 * WAAROM (8 december 2026, eerste echte sync). getAdMeta leest FROM ad_group_ad, en die resource is
 * per (ad group, ad): `customers/{c}/adGroupAds/{ad_group_id}~{ad_id}`. Dezelfde ad kan in meer ad
 * groups staan, en dan kwamen er twee rijen met dezelfde sleutel in één upsert. Postgres weigert dat
 * hele blok ("ON CONFLICT DO UPDATE command cannot affect row a second time"), dus geen enkele ad
 * kreeg zijn final URL.
 *
 * DE REGEL. De ad zelf (type, final_urls) hoort bij de ad en is in elke kopie gelijk; alleen de
 * koppeling (campagne, ad group, status van de ad group-ad) verschilt. We houden de koppeling die het
 * meest zegt over wat er nu draait: ENABLED vóór PAUSED vóór de rest, daarna de eerste op
 * campagne- en ad-groupnaam (vast, dus elke sync dezelfde keuze). Een final URL die alleen in een
 * andere kopie staat, nemen we over: die gaat niet verloren.
 *
 * Wat de tabel niet kan dragen: de tweede ad group van een gedeelde ad. De landingspagina-audit
 * zoekt ads op ad_group_name en ziet een gedeelde ad dus onder één groep. Meer kan alleen met een
 * andere sleutel (client_id, ad_group_id, ad_id), en dat is een migratie.
 */
export function eenRijPerAd(rijen: readonly AdMetaApiResult[]): AdMetaApiResult[] {
  const rang = (r: AdMetaApiResult) => STATUS_RANG[r.status ?? ""] ?? 2;
  const naam = (r: AdMetaApiResult) => `${r.campaignName ?? ""}\t${r.adGroupName ?? ""}`;
  const perAd = new Map<string, AdMetaApiResult[]>();
  for (const r of rijen) {
    const lijst = perAd.get(r.adId);
    if (lijst) lijst.push(r);
    else perAd.set(r.adId, [r]);
  }
  const uit: AdMetaApiResult[] = [];
  for (const lijst of perAd.values()) {
    if (lijst.length === 1) { uit.push(lijst[0]); continue; }
    const gesorteerd = [...lijst].sort((a, b) => rang(a) - rang(b) || (naam(a) < naam(b) ? -1 : naam(a) > naam(b) ? 1 : 0));
    const winnaar = gesorteerd[0];
    uit.push({
      ...winnaar,
      finalUrl: winnaar.finalUrl ?? gesorteerd.find((r) => r.finalUrl)?.finalUrl ?? null,
      adType: winnaar.adType ?? gesorteerd.find((r) => r.adType)?.adType ?? null,
    });
  }
  return uit;
}

// ── De database-rijen voor de upserts (migratie 020). ──

/** Een rij van rsaAssetToDbRow zoals de tabel hem vóór migratie 134 aanneemt: zonder de ruwe kolom, NOT_APPLICABLE als UNKNOWN. */
export function rsaRijZonder134(rij: Record<string, unknown>): Record<string, unknown> {
  const { performance_label_ruw: _ruw, ...rest } = rij;
  return rest.performance_label === "NOT_APPLICABLE" ? { ...rest, performance_label: "UNKNOWN" } : rest;
}

export function rsaAssetToDbRow(result: RsaAssetApiResult, clientId: string): Record<string, unknown> {
  return {
    client_id: clientId,
    month: result.month,
    campaign_name: result.campaignName,
    ad_group_name: result.adGroupName,
    ad_id: result.adId,
    asset_id: result.assetId,
    field_type: result.fieldType,
    asset_text: result.assetText,
    pinned_field: result.pinnedField,
    performance_label: result.performanceLabel,
    // Migratie 134; zonder die kolom (of met de oude CHECK zonder NOT_APPLICABLE) schrijft de sync de rijen van
    // rsaRijZonder134 (lib/sync/orchestrator.ts, schrijfMetTerugval).
    performance_label_ruw: result.performanceLabelRuw,
    impressions: Math.round(result.impressions),
    clicks: Math.round(result.clicks),
    conversions: Math.round(result.conversions * 100) / 100,
    cost: Math.round(result.cost * 100) / 100,
    synced_at: new Date().toISOString(),
  };
}

export function adMetaToDbRow(result: AdMetaApiResult, clientId: string): Record<string, unknown> {
  return {
    client_id: clientId,
    ad_id: result.adId,
    campaign_name: result.campaignName,
    ad_group_name: result.adGroupName,
    ad_type: result.adType,
    final_url: result.finalUrl,
    status: result.status,
    approval_status: result.approvalStatus ?? null,
    review_status: result.reviewStatus ?? null,
    primary_status: result.primaryStatus ?? null,
    primary_status_reasons: result.primaryStatusReasons && result.primaryStatusReasons.length > 0 ? result.primaryStatusReasons.join(",") : null,
    ad_strength: result.adStrength ?? null,
    updated_at: new Date().toISOString(),
  };
}

// ── Display-afbeeldingen (migratie 102) ─────────────────────────────────────
//
// Zelfde resource als de RSA-mapper hierboven (ad_group_ad_asset_view), nu op de beeld-
// veldtypes i.p.v. HEADLINE/DESCRIPTION. asset.image_asset.full_size.url is het veld dat
// getPmaxAssetPerformanceByMonth (google-ads.ts) al bewezen gebruikt, alleen daar via
// asset_group_asset i.p.v. deze resource.

export interface DisplayImageAssetApiResult {
  campaignName: string | null;
  adGroupName: string | null;
  adId: string;
  assetId: string;
  fieldType: string;
  imageUrl: string;
}

export function mapDisplayImageAssetApiRow(row: ApiRow): DisplayImageAssetApiResult | null {
  const view = (field(row, "adGroupAdAssetView", "ad_group_ad_asset_view") ?? {}) as ApiRow;
  const asset = (row.asset ?? {}) as ApiRow;
  const adGroupAd = (field(row, "adGroupAd", "ad_group_ad") ?? {}) as ApiRow;
  const ad = (adGroupAd.ad ?? {}) as ApiRow;
  const imageAsset = (field(asset, "imageAsset", "image_asset") ?? {}) as ApiRow;
  const fullSize = (field(imageAsset, "fullSize", "full_size") ?? {}) as ApiRow;

  const imageUrl = asString(fullSize.url);
  const adId = asString(ad.id) ?? String(ad.id ?? "");
  const assetId = asString(asset.id) ?? String(asset.id ?? "");
  if (!imageUrl || !adId || !assetId) return null;

  return {
    campaignName: asString((row.campaign as ApiRow | undefined)?.name),
    adGroupName: asString((field(row, "adGroup", "ad_group") as ApiRow | undefined)?.name),
    adId,
    assetId,
    fieldType: asString(field(view, "fieldType", "field_type")) ?? "",
    imageUrl,
  };
}

export function displayImageAssetToDbRow(result: DisplayImageAssetApiResult, clientId: string): Record<string, unknown> {
  return {
    client_id: clientId,
    ad_id: result.adId,
    asset_id: result.assetId,
    campaign_name: result.campaignName,
    ad_group_name: result.adGroupName,
    field_type: result.fieldType,
    image_url: result.imageUrl,
    synced_at: new Date().toISOString(),
  };
}

// ── RSA-tekstverrijking (bekende Google Ads API-beperking) ────────────────────────────────
// Google geeft ad_group_ad.ad.responsive_search_ad.headlines vaak LEEG terug zodra de query op
// segments.month + metrics segmenteert. De betrouwbare oplossing is een APARTE, niet-
// gesegmenteerde query (alleen structuur, geen metrics) die per ad_id de teksten levert; die
// mergen we in de creative-rijen waar de inline-tekst leeg is. Puur en los getest.

export interface AdRsaText {
  headlines: string[];
  descriptions: string[];
  finalUrls: string[];
}

// Trekt de tekst uit een responsive_search_ad.headlines/descriptions-array van {text}-objecten
// (camelCase en snake_case afgevangen), lege teksten eruit gefilterd.
export function extractResponsiveTexts(items: unknown): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((i) => (i && typeof i === "object" ? String((i as Record<string, unknown>).text ?? "") : ""))
    .filter((t) => t.trim().length > 0);
}

// Bouwt de ad_id -> teksten-map uit de rijen van de niet-gesegmenteerde structuur-query.
export function buildAdTextMap(rows: Array<Record<string, unknown>>): Map<string, AdRsaText> {
  const map = new Map<string, AdRsaText>();
  for (const row of rows) {
    const aga = (row.adGroupAd ?? row.ad_group_ad) as Record<string, unknown> | undefined;
    const ad = aga?.ad as Record<string, unknown> | undefined;
    const adId = String(ad?.id ?? "");
    if (!adId) continue;
    const rsa = (ad?.responsiveSearchAd ?? ad?.responsive_search_ad) as Record<string, unknown> | undefined;
    map.set(adId, {
      headlines: extractResponsiveTexts(rsa?.headlines),
      descriptions: extractResponsiveTexts(rsa?.descriptions),
      finalUrls: ((ad?.finalUrls ?? ad?.final_urls ?? []) as unknown[]).map(String).filter(Boolean),
    });
  }
  return map;
}

// Vult per creative-rij de lege tekstvelden aan uit de map (op ad_id). Rijen die al tekst
// hebben blijven ongemoeid; ontbreekt de ad in de map, dan blijft het veld leeg.
export function applyAdText<T extends { adId: string; headlines: string[]; descriptions: string[]; finalUrls: string[] }>(
  creatives: T[],
  textByAd: Map<string, AdRsaText>
): T[] {
  return creatives.map((c) => {
    if (c.headlines.length > 0 && c.descriptions.length > 0 && c.finalUrls.length > 0) return c;
    const t = textByAd.get(c.adId);
    if (!t) return c;
    return {
      ...c,
      headlines: c.headlines.length > 0 ? c.headlines : t.headlines,
      descriptions: c.descriptions.length > 0 ? c.descriptions : t.descriptions,
      finalUrls: c.finalUrls.length > 0 ? c.finalUrls : t.finalUrls,
    };
  });
}
