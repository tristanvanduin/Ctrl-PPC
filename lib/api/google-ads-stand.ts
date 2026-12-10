// De STANDEN van pakket 1 van het sync-advies (stap 3, 10 december 2026): de rijen van vier vragen die de sync
// erbij stelt, van een REST-rij (camelCase; int64 als tekst) naar een vaste vorm. Puur, zonder IO; de vragen zelf
// staan in lib/api/google-ads.ts (daar leest de privacytoets G12 de resources), het schrijven in lib/sync/pakket1.ts.
//
//   zoekwoordinventaris   FROM ad_group_criterion (KEYWORD, niet negatief, zonder segment): ALLE zoekwoorden, ook
//                         zonder vertoningen, met de kwaliteitsscore en zijn onderdelen als stand van vandaag, de
//                         status van de beoordeling en of Google het zoekwoord zelden toont.
//                         https://developers.google.com/google-ads/api/fields/v23/ad_group_criterion
//   doelgroeplijsten      FROM user_list: soort, grootte (Search en Display), lidmaatschap en looptijd.
//                         https://developers.google.com/google-ads/api/fields/v23/user_list
//   productcatalogus      FROM shopping_product (account scope): alle producten uit de gekoppelde Merchant
//                         Center-accounts met prijs, status, issues, custom labels, merk en producttype, en de
//                         prestaties over het venster van de vraag.
//                         https://developers.google.com/google-ads/api/fields/v23/shopping_product
//   PMax-zoektermen       FROM campaign_search_term_view (alleen Performance Max): de zoektermen met kosten.
//                         https://developers.google.com/google-ads/api/fields/v23/campaign_search_term_view
//
// Elk veld bestaat ook in v26 (de lokale vergelijking van de veldlijsten, richtlijnen 1.8). Een enumwaarde die we
// niet kennen blijft als tekst staan (nooit UNKNOWN maken: dat verborg bij het RSA-label een nieuwe waarde).

import { normaliseerItemId } from "@/lib/sync/productprijzen";

type Rij = Record<string, unknown>;

const veld = (o: unknown, camel: string, snake: string): unknown => {
  if (!o || typeof o !== "object") return undefined;
  const r = o as Rij;
  return r[camel] ?? r[snake];
};
const tekst = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));
const getal = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const jaNee = (v: unknown): boolean | null => (v === null || v === undefined || v === "" ? null : String(v).toLowerCase() === "true");
const lijst = (v: unknown): string[] => (Array.isArray(v) ? v.map(String).filter(Boolean) : []);
const micros = (v: unknown): number | null => { const n = getal(v); return n === null ? null : n / 1_000_000; };

// ── Zoekwoordinventaris ──────────────────────────────────────────────────────

export interface ZoekwoordStand {
  campaignId: string;
  campaignName: string;
  campaignStatus: string | null;
  adGroupId: string;
  adGroupName: string;
  adGroupStatus: string | null;
  keywordId: string;
  tekst: string;
  matchType: string | null;
  status: string | null;
  /** ELIGIBLE of RARELY_SERVED (weinig zoekvolume). */
  bediening: string | null;
  /** APPROVED, DISAPPROVED, PENDING_REVIEW, UNDER_REVIEW. */
  beoordeling: string | null;
  primaireStatus: string | null;
  primaireStatusRedenen: string[];
  /** quality_info: de stand van vandaag (ATTRIBUTE), null als Google te weinig weet. */
  kwaliteitsscore: number | null;
  advertentierelevantie: string | null;
  bestemmingspagina: string | null;
  verwachteCtr: string | null;
  /** position_estimates.first_page_cpc_micros, in de valuta van het account. */
  eerstePaginaBod: number | null;
  effectiefBod: number | null;
}

export function zoekwoordStandUitRij(row: Rij): ZoekwoordStand | null {
  const c = (row.campaign ?? {}) as Rij;
  const ag = (veld(row, "adGroup", "ad_group") ?? {}) as Rij;
  const k = (veld(row, "adGroupCriterion", "ad_group_criterion") ?? {}) as Rij;
  const kw = (k.keyword ?? {}) as Rij;
  const kwaliteit = veld(k, "qualityInfo", "quality_info") as Rij | undefined;
  const positie = veld(k, "positionEstimates", "position_estimates") as Rij | undefined;
  const keywordId = tekst(veld(k, "criterionId", "criterion_id"));
  if (!keywordId) return null;
  return {
    campaignId: String(c.id ?? ""),
    campaignName: String(c.name ?? ""),
    campaignStatus: tekst(c.status),
    adGroupId: String(ag.id ?? ""),
    adGroupName: String(ag.name ?? ""),
    adGroupStatus: tekst(ag.status),
    keywordId,
    tekst: String(kw.text ?? ""),
    matchType: tekst(veld(kw, "matchType", "match_type")),
    status: tekst(k.status),
    bediening: tekst(veld(k, "systemServingStatus", "system_serving_status")),
    beoordeling: tekst(veld(k, "approvalStatus", "approval_status")),
    primaireStatus: tekst(veld(k, "primaryStatus", "primary_status")),
    primaireStatusRedenen: lijst(veld(k, "primaryStatusReasons", "primary_status_reasons")),
    kwaliteitsscore: getal(veld(kwaliteit, "qualityScore", "quality_score")),
    advertentierelevantie: tekst(veld(kwaliteit, "creativeQualityScore", "creative_quality_score")),
    bestemmingspagina: tekst(veld(kwaliteit, "postClickQualityScore", "post_click_quality_score")),
    verwachteCtr: tekst(veld(kwaliteit, "searchPredictedCtr", "search_predicted_ctr")),
    eerstePaginaBod: micros(veld(positie, "firstPageCpcMicros", "first_page_cpc_micros")),
    effectiefBod: micros(veld(k, "effectiveCpcBidMicros", "effective_cpc_bid_micros")),
  };
}

export function zoekwoordStandNaarDb(z: ZoekwoordStand, clientId: string, nu: string): Rij {
  return {
    client_id: clientId, campaign_id: z.campaignId, campaign_name: z.campaignName, campaign_status: z.campaignStatus,
    ad_group_id: z.adGroupId, ad_group_name: z.adGroupName, ad_group_status: z.adGroupStatus, keyword_id: z.keywordId,
    keyword_text: z.tekst, match_type: z.matchType, status: z.status, serving_status: z.bediening, approval_status: z.beoordeling,
    primary_status: z.primaireStatus, primary_status_reasons: z.primaireStatusRedenen.length > 0 ? z.primaireStatusRedenen.join(",") : null,
    quality_score: z.kwaliteitsscore, creative_quality: z.advertentierelevantie, post_click_quality: z.bestemmingspagina,
    search_predicted_ctr: z.verwachteCtr, first_page_cpc: z.eerstePaginaBod, effective_cpc_bid: z.effectiefBod, opgehaald_op: nu,
  };
}

// ── Doelgroeplijsten ─────────────────────────────────────────────────────────

export interface DoelgroeplijstStand {
  id: string;
  naam: string;
  /** REMARKETING, RULE_BASED, LOGICAL, CRM_BASED, LOOKALIKE, SIMILAR, EXTERNAL_REMARKETING. */
  soort: string | null;
  /** Geschat aantal gebruikers; null als Google het nog niet bepaalde. */
  grootteSearch: number | null;
  grootteDisplay: number | null;
  grootteKlasseSearch: string | null;
  /** OPEN of CLOSED. */
  lidmaatschap: string | null;
  looptijdDagen: number | null;
  geschiktSearch: boolean | null;
  geschiktDisplay: boolean | null;
  /** UNUSED: Google sloot de lijst wegens inactiviteit. */
  sluitreden: string | null;
  /** Bij een gedeelde lijst: ENABLED of DISABLED voor dit account. */
  accountStatus: string | null;
}

export function doelgroeplijstUitRij(row: Rij): DoelgroeplijstStand | null {
  const u = (veld(row, "userList", "user_list") ?? {}) as Rij;
  const id = tekst(u.id);
  if (!id) return null;
  return {
    id,
    naam: String(u.name ?? ""),
    soort: tekst(u.type),
    grootteSearch: getal(veld(u, "sizeForSearch", "size_for_search")),
    grootteDisplay: getal(veld(u, "sizeForDisplay", "size_for_display")),
    grootteKlasseSearch: tekst(veld(u, "sizeRangeForSearch", "size_range_for_search")),
    lidmaatschap: tekst(veld(u, "membershipStatus", "membership_status")),
    looptijdDagen: getal(veld(u, "membershipLifeSpan", "membership_life_span")),
    geschiktSearch: jaNee(veld(u, "eligibleForSearch", "eligible_for_search")),
    geschiktDisplay: jaNee(veld(u, "eligibleForDisplay", "eligible_for_display")),
    sluitreden: tekst(veld(u, "closingReason", "closing_reason")),
    accountStatus: tekst(veld(u, "accountUserListStatus", "account_user_list_status")),
  };
}

export function doelgroeplijstNaarDb(l: DoelgroeplijstStand, clientId: string, nu: string): Rij {
  return {
    client_id: clientId, user_list_id: l.id, name: l.naam, type: l.soort, size_for_search: l.grootteSearch, size_for_display: l.grootteDisplay,
    size_range_for_search: l.grootteKlasseSearch, membership_status: l.lidmaatschap, membership_life_span: l.looptijdDagen,
    eligible_for_search: l.geschiktSearch, eligible_for_display: l.geschiktDisplay, closing_reason: l.sluitreden,
    account_user_list_status: l.accountStatus, opgehaald_op: nu,
  };
}

// ── Productcatalogus ─────────────────────────────────────────────────────────

export interface ProductStand {
  /** Genormaliseerd zoals de productrijen (normaliseerItemId). */
  itemId: string;
  titel: string | null;
  merk: string | null;
  prijs: number | null;
  valuta: string | null;
  /** ELIGIBLE, ELIGIBLE_LIMITED, NOT_ELIGIBLE. */
  status: string | null;
  /** De issues van Google, als korte codes ("error_type"); leeg zonder issues. */
  issues: string[];
  /** Het zwaarste issue: ERROR (niet getoond), WARNING (beperkt), of null. */
  zwaarsteIssue: string | null;
  customLabels: [string | null, string | null, string | null, string | null, string | null];
  productType1: string | null;
  productType2: string | null;
  beschikbaarheid: string | null;
  kanaal: string | null;
  feedLabel: string | null;
  merchantId: string | null;
  vertoningen: number;
  klikken: number;
  kosten: number;
  conversies: number;
  conversiewaarde: number;
}

/**
 * Een issue van shopping_product.issues (ShoppingProduct.ProductIssue, v23: error_code, ads_severity, attribute_name,
 * description, ...; https://developers.google.com/google-ads/api/reference/rpc/v23/ShoppingProduct.ProductIssue).
 * ads_severity (ProductIssueSeverity) ERROR: het product wordt niet getoond; WARNING: beperkt.
 */
function issueCodes(v: unknown): { codes: string[]; zwaarste: string | null } {
  const lijstIssues = Array.isArray(v) ? (v as Rij[]) : [];
  const codes: string[] = [];
  let zwaarste: string | null = null;
  for (const i of lijstIssues) {
    const code = tekst(veld(i, "errorCode", "error_code")) ?? tekst(veld(i, "attributeName", "attribute_name"));
    if (code) codes.push(code);
    const ernst = tekst(veld(i, "adsSeverity", "ads_severity"));
    if (ernst === "ERROR") zwaarste = "ERROR";
    else if (ernst === "WARNING" && zwaarste !== "ERROR") zwaarste = "WARNING";
  }
  return { codes: [...new Set(codes)], zwaarste };
}

export function productStandUitRij(row: Rij): ProductStand | null {
  const p = (veld(row, "shoppingProduct", "shopping_product") ?? {}) as Rij;
  const m = (row.metrics ?? {}) as Rij;
  const itemId = normaliseerItemId(tekst(veld(p, "itemId", "item_id")));
  if (!itemId) return null;
  const prijsMicros = getal(veld(p, "priceMicros", "price_micros"));
  const { codes, zwaarste } = issueCodes(p.issues);
  return {
    itemId,
    titel: tekst(p.title),
    merk: tekst(p.brand),
    prijs: prijsMicros !== null && prijsMicros > 0 ? prijsMicros / 1_000_000 : null,
    valuta: tekst(veld(p, "currencyCode", "currency_code"))?.toUpperCase() ?? null,
    status: tekst(p.status),
    issues: codes,
    zwaarsteIssue: zwaarste,
    customLabels: [0, 1, 2, 3, 4].map((i) => tekst(veld(p, `customAttribute${i}`, `custom_attribute${i}`))) as ProductStand["customLabels"],
    productType1: tekst(veld(p, "productTypeLevel1", "product_type_level1")),
    productType2: tekst(veld(p, "productTypeLevel2", "product_type_level2")),
    beschikbaarheid: tekst(p.availability),
    kanaal: tekst(p.channel),
    feedLabel: tekst(veld(p, "feedLabel", "feed_label")),
    merchantId: tekst(veld(p, "merchantCenterId", "merchant_center_id")),
    vertoningen: getal(m.impressions) ?? 0,
    klikken: getal(m.clicks) ?? 0,
    kosten: (getal(veld(m, "costMicros", "cost_micros")) ?? 0) / 1_000_000,
    conversies: getal(m.conversions) ?? 0,
    conversiewaarde: getal(veld(m, "conversionsValue", "conversions_value")) ?? 0,
  };
}

export function productStandNaarDb(p: ProductStand, clientId: string, nu: string, venster: { van: string; tot: string }): Rij {
  return {
    client_id: clientId, item_id: p.itemId, title: p.titel, brand: p.merk, price: p.prijs, currency_code: p.valuta, status: p.status,
    issues: p.issues.length > 0 ? p.issues.join(",") : null, issue_severity: p.zwaarsteIssue,
    custom_label_0: p.customLabels[0], custom_label_1: p.customLabels[1], custom_label_2: p.customLabels[2],
    custom_label_3: p.customLabels[3], custom_label_4: p.customLabels[4], product_type_l1: p.productType1, product_type_l2: p.productType2,
    availability: p.beschikbaarheid, channel: p.kanaal, feed_label: p.feedLabel, merchant_center_id: p.merchantId,
    impressions: p.vertoningen, clicks: p.klikken, cost: Math.round(p.kosten * 100) / 100, conversions: p.conversies,
    conversions_value: Math.round(p.conversiewaarde * 100) / 100, metrics_van: venster.van, metrics_tot: venster.tot, opgehaald_op: nu,
  };
}

/**
 * Eén rij per product-id: dezelfde id kan per feedlabel, kanaal of Merchant Center-account dubbel staan. De cijfers
 * tellen op, de rest komt van de rij met de meeste vertoningen. Puur.
 */
export function eenRijPerProduct(producten: readonly ProductStand[]): ProductStand[] {
  const per = new Map<string, ProductStand>();
  for (const p of [...producten].sort((a, b) => b.vertoningen - a.vertoningen)) {
    const er = per.get(p.itemId);
    if (!er) { per.set(p.itemId, { ...p, issues: [...p.issues] }); continue; }
    er.vertoningen += p.vertoningen; er.klikken += p.klikken; er.kosten += p.kosten; er.conversies += p.conversies; er.conversiewaarde += p.conversiewaarde;
    er.issues = [...new Set([...er.issues, ...p.issues])];
    if (p.zwaarsteIssue === "ERROR" || (p.zwaarsteIssue === "WARNING" && !er.zwaarsteIssue)) er.zwaarsteIssue = p.zwaarsteIssue;
  }
  return [...per.values()];
}

// ── PMax-zoektermen ──────────────────────────────────────────────────────────

export interface PmaxZoektermRij {
  /** "2026-11-01" (segments.month). */
  maand: string;
  campaignId: string;
  campaignName: string;
  zoekterm: string;
  vertoningen: number;
  klikken: number;
  kosten: number;
  conversies: number;
  conversiewaarde: number;
}

export function pmaxZoektermUitRij(row: Rij): PmaxZoektermRij | null {
  const c = (row.campaign ?? {}) as Rij;
  const v = (veld(row, "campaignSearchTermView", "campaign_search_term_view") ?? {}) as Rij;
  const s = (row.segments ?? {}) as Rij;
  const m = (row.metrics ?? {}) as Rij;
  const zoekterm = tekst(veld(v, "searchTerm", "search_term"));
  const maand = tekst(s.month);
  if (!zoekterm || !maand) return null;
  return {
    maand, campaignId: String(c.id ?? ""), campaignName: String(c.name ?? ""), zoekterm,
    vertoningen: getal(m.impressions) ?? 0, klikken: getal(m.clicks) ?? 0, kosten: (getal(veld(m, "costMicros", "cost_micros")) ?? 0) / 1_000_000,
    conversies: getal(m.conversions) ?? 0, conversiewaarde: getal(veld(m, "conversionsValue", "conversions_value")) ?? 0,
  };
}

export function pmaxZoektermNaarDb(r: PmaxZoektermRij, clientId: string, nu: string): Rij {
  return {
    client_id: clientId, month: r.maand, campaign_id: r.campaignId, campaign_name: r.campaignName, search_term: r.zoekterm,
    impressions: r.vertoningen, clicks: r.klikken, cost: Math.round(r.kosten * 100) / 100, conversions: r.conversies,
    conversions_value: Math.round(r.conversiewaarde * 100) / 100, synced_at: nu,
  };
}
