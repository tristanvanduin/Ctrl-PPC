// Elke enumwaarde in een GAQL-filter bestaat in de API-versie die we aanroepen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/api/__gaql_enums_test.ts
//
// WAAROM (8 december 2026, eerste echte sync, sync_runs 16c3493a). ads_video_placements faalde met
// HTTP 400 INVALID_ARGUMENT: het filter `campaign.advertising_channel_type IN ('VIDEO', 'DEMAND_GEN',
// 'DISCOVERY')` noemde een waarde die v23 niet meer kent. Eén onbekende enumwaarde maakt de hele query
// ongeldig (QueryError BAD_ENUM_CONSTANT: "A condition used in the query references an invalid enum
// constant", developers.google.com/google-ads/api/reference/rpc/v23/QueryErrorEnum.QueryError), en dat
// zie je pas tegen de echte API.
//
// HOE. Een momentopname van de enumwaarden per filterveld, letterlijk uit de v23-veldreferentie
// (developers.google.com/google-ads/api/fields/v23/<resource>, "Data Type ENUM ..."), gelezen op
// 8 december 2026. De test zoekt in lib/api/google-ads.ts elke `veld = 'X'`, `veld != 'X'` en
// `veld IN ('X', ...)` in een GAQL-query en eist dat X in de lijst van dat veld staat. Een filter op een
// veld dat NIET in de momentopname staat, laat de test ook falen: dan eerst de lijst uit de referentie
// overnemen, met de bron. Bij een nieuwe API-versie: de lijsten opnieuw uit de referentie halen.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { VIDEO_CAMPAIGN_TYPES } from "./google-ads";
import { WEKELIJKS_WIJZIGINGSSOORTEN, WIJZIGINGSSOORTEN_ZONDER_EENHEID, CHANGE_STATUS_SOORTEN_V23 } from "../sync/wekelijkse-laag";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

/** CriterionType (v23), voor ad_group_criterion.type en campaign_criterion.type. */
const CRITERION_TYPE: readonly string[] = [
    "AD_SCHEDULE", "AGE_RANGE", "APP_PAYMENT_MODEL", "AUDIENCE", "BRAND", "BRAND_LIST", "CARRIER", "COMBINED_AUDIENCE", "CONTENT_LABEL",
    "CUSTOM_AFFINITY", "CUSTOM_AUDIENCE", "CUSTOM_INTENT", "DEVICE", "GENDER", "INCOME_RANGE", "IP_BLOCK", "KEYWORD", "KEYWORD_THEME",
    "LANGUAGE", "LIFE_EVENT", "LISTING_GROUP", "LISTING_SCOPE", "LOCAL_SERVICE_ID", "LOCATION", "LOCATION_GROUP", "MOBILE_APPLICATION",
    "MOBILE_APP_CATEGORY", "MOBILE_DEVICE", "NEGATIVE_KEYWORD_LIST", "OPERATING_SYSTEM_VERSION", "PARENTAL_STATUS", "PLACEMENT",
    "PLACEMENT_LIST", "PROXIMITY", "SEARCH_THEME", "TOPIC", "UNKNOWN", "UNSPECIFIED", "USER_INTEREST", "USER_LIST",
    "VERTICAL_ADS_ITEM_GROUP_RULE", "VERTICAL_ADS_ITEM_GROUP_RULE_LIST", "VIDEO_LINEUP", "WEBPAGE", "WEBPAGE_LIST", "YOUTUBE_CHANNEL",
    "YOUTUBE_VIDEO",
];

/** v23, per veld de waarden uit "Data Type ENUM" op developers.google.com/google-ads/api/fields/v23/<resource>. */
const V23_ENUMS: Record<string, readonly string[]> = {
  "ad_group.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  "ad_group_ad.ad.type": [
    "APP_AD", "APP_ENGAGEMENT_AD", "APP_PRE_REGISTRATION_AD", "CALL_AD", "DEMAND_GEN_CAROUSEL_AD", "DEMAND_GEN_MULTI_ASSET_AD",
    "DEMAND_GEN_PRODUCT_AD", "DEMAND_GEN_VIDEO_RESPONSIVE_AD", "DYNAMIC_HTML5_AD", "EXPANDED_DYNAMIC_SEARCH_AD", "EXPANDED_TEXT_AD",
    "HOTEL_AD", "HTML5_UPLOAD_AD", "IMAGE_AD", "IN_FEED_VIDEO_AD", "LEGACY_APP_INSTALL_AD", "LEGACY_RESPONSIVE_DISPLAY_AD", "LOCAL_AD",
    "RESPONSIVE_DISPLAY_AD", "RESPONSIVE_SEARCH_AD", "SHOPPING_COMPARISON_LISTING_AD", "SHOPPING_PRODUCT_AD", "SHOPPING_SMART_AD",
    "SMART_CAMPAIGN_AD", "TEXT_AD", "TRAVEL_AD", "UNKNOWN", "UNSPECIFIED", "VIDEO_AD", "VIDEO_BUMPER_AD",
    "VIDEO_NON_SKIPPABLE_IN_STREAM_AD", "VIDEO_RESPONSIVE_AD", "VIDEO_TRUEVIEW_IN_STREAM_AD", "YOUTUBE_AUDIO_AD",
  ],
  "ad_group_ad.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  "ad_group_ad_asset_view.field_type": [
    "AD_IMAGE", "BOOK_ON_GOOGLE", "BUSINESS_LOGO", "BUSINESS_MESSAGE", "BUSINESS_NAME", "CALL", "CALLOUT", "CALL_TO_ACTION",
    "CALL_TO_ACTION_SELECTION", "DEMAND_GEN_CAROUSEL_CARD", "DESCRIPTION", "HEADLINE", "HOTEL_CALLOUT", "HOTEL_PROPERTY",
    "LANDING_PAGE_PREVIEW", "LANDSCAPE_LOGO", "LEAD_FORM", "LOGO", "LONG_DESCRIPTION", "LONG_HEADLINE", "MANDATORY_AD_TEXT",
    "MARKETING_IMAGE", "MEDIA_BUNDLE", "MOBILE_APP", "PORTRAIT_MARKETING_IMAGE", "PRICE", "PROMOTION", "RELATED_YOUTUBE_VIDEOS",
    "SITELINK", "SQUARE_MARKETING_IMAGE", "STRUCTURED_SNIPPET", "TALL_PORTRAIT_MARKETING_IMAGE", "UNKNOWN", "UNSPECIFIED", "VIDEO",
    "YOUTUBE_VIDEO",
  ],
  "ad_group_criterion.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  "ad_group_criterion.type": CRITERION_TYPE,
  "asset_group.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  // AssetLinkStatus, https://developers.google.com/google-ads/api/fields/v23/asset_group_asset (gelezen 10 december 2026).
  "asset_group_asset.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  // Geen DISCOVERY: die waarde is uit de enum (Discovery-campagnes zijn Demand Gen geworden).
  "campaign.advertising_channel_type": [
    "DEMAND_GEN", "DISPLAY", "HOTEL", "LOCAL", "LOCAL_SERVICES", "MULTI_CHANNEL", "PERFORMANCE_MAX", "SEARCH", "SHOPPING", "SMART",
    "TRAVEL", "UNKNOWN", "UNSPECIFIED", "VIDEO",
  ],
  "campaign.status": ["ENABLED", "PAUSED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  // CampaignSharedSetStatus en SharedSetStatus (v23, gelezen 10 december 2026):
  // developers.google.com/google-ads/api/fields/v23/campaign_shared_set en .../v23/shared_set.
  "campaign_shared_set.status": ["ENABLED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  // Zelfde CriterionType-enum als ad_group_criterion.type.
  "campaign_criterion.type": CRITERION_TYPE,
  "change_event.change_resource_type": [
    "AD", "AD_GROUP", "AD_GROUP_AD", "AD_GROUP_ASSET", "AD_GROUP_BID_MODIFIER", "AD_GROUP_CRITERION", "AD_GROUP_FEED", "ASSET",
    "ASSET_SET", "ASSET_SET_ASSET", "CAMPAIGN", "CAMPAIGN_ASSET", "CAMPAIGN_ASSET_SET", "CAMPAIGN_BUDGET", "CAMPAIGN_CRITERION",
    "CAMPAIGN_FEED", "CUSTOMER_ASSET", "FEED", "FEED_ITEM", "UNKNOWN", "UNSPECIFIED",
  ],
  // ChangeStatusResourceType (v23 en v26, gelezen 10 december 2026, de poort van de wekelijkse laag):
  // developers.google.com/google-ads/api/fields/v23/change_status en .../v26/change_status.
  "change_status.resource_type": [
    "AD_GROUP", "AD_GROUP_AD", "AD_GROUP_ASSET", "AD_GROUP_BID_MODIFIER", "AD_GROUP_CRITERION", "AD_GROUP_FEED", "ASSET", "ASSET_GROUP",
    "ASSET_SET", "CAMPAIGN", "CAMPAIGN_ASSET", "CAMPAIGN_ASSET_SET", "CAMPAIGN_BUDGET", "CAMPAIGN_CRITERION", "CAMPAIGN_FEED",
    "CAMPAIGN_SHARED_SET", "COMBINED_AUDIENCE", "CUSTOMER_ASSET", "FEED", "FEED_ITEM", "SHARED_SET", "UNKNOWN", "UNSPECIFIED",
  ],
  // CriterionType, zelfde enum (v23, gelezen 10 december 2026, review sync-pakket 1 punt 7; ook in v24):
  // developers.google.com/google-ads/api/fields/v23/customer_negative_criterion.
  "customer_negative_criterion.type": CRITERION_TYPE,
  "customer_client.status": ["CANCELED", "CLOSED", "ENABLED", "SUSPENDED", "UNKNOWN", "UNSPECIFIED"],
  "geographic_view.location_type": ["AREA_OF_INTEREST", "LOCATION_OF_PRESENCE", "UNKNOWN", "UNSPECIFIED"],
  "shared_set.status": ["ENABLED", "REMOVED", "UNKNOWN", "UNSPECIFIED"],
  "shared_set.type": [
    "ACCOUNT_LEVEL_NEGATIVE_KEYWORDS", "BRANDS", "NEGATIVE_KEYWORDS", "NEGATIVE_PLACEMENTS", "UNKNOWN", "UNSPECIFIED",
    "VERTICAL_ADS_ITEM_GROUP_RULE_LIST", "WEBPAGES",
  ],
};

/** De GAQL-queries in een bronbestand: template-literals met SELECT ... FROM. */
function gaqlQueries(bron: string): string[] {
  return [...bron.matchAll(/`([^`]*\bSELECT\b[^`]*\bFROM\b[^`]*)`/g)].map((m) => m[1]);
}

/** Per filter: het veld en de letterlijke enumwaarden (`= 'X'`, `!= 'X'`, `IN ('X', 'Y')`, `NOT IN (...)`). */
function enumFilters(query: string): { veld: string; waarden: string[] }[] {
  const uit: { veld: string; waarden: string[] }[] = [];
  const re = /\b([a-z_]+(?:\.[a-z_0-9]+)+)\s*(?:=|!=|NOT\s+IN|IN)\s*\(?\s*((?:'[A-Z][A-Z_0-9]*'\s*,?\s*)+)\)?/g;
  for (const m of query.matchAll(re)) {
    uit.push({ veld: m[1], waarden: [...m[2].matchAll(/'([A-Z][A-Z_0-9]*)'/g)].map((w) => w[1]) });
  }
  return uit;
}

function main() {
  console.log("De parser zelf (anders zegt 'alles geldig' niets)");
  {
    const q = "SELECT campaign.id FROM campaign WHERE campaign.advertising_channel_type IN ('VIDEO', 'DISCOVERY') AND campaign.status != 'REMOVED' AND metrics.impressions > 0";
    const f = enumFilters(q);
    check("vindt IN-lijst en !=", JSON.stringify(f) === JSON.stringify([
      { veld: "campaign.advertising_channel_type", waarden: ["VIDEO", "DISCOVERY"] },
      { veld: "campaign.status", waarden: ["REMOVED"] },
    ]), JSON.stringify(f));
    const fout = f.flatMap((x) => x.waarden.filter((w) => !(V23_ENUMS[x.veld] ?? []).includes(w)));
    check("de oude fout wordt afgekeurd", JSON.stringify(fout) === JSON.stringify(["DISCOVERY"]), JSON.stringify(fout));
    check("datums en tekst zijn geen enumwaarden", enumFilters("SELECT a FROM b WHERE segments.date BETWEEN '2026-01-01' AND '2026-02-01' AND campaign.name = 'Merk'").length === 0);
  }

  console.log("Elke enumwaarde in lib/api/google-ads.ts bestaat in v23");
  const bron = readFileSync(join(process.cwd(), "lib/api/google-ads.ts"), "utf8");
  const queries = gaqlQueries(bron);
  check("er zijn queries gevonden", queries.length > 40, String(queries.length));
  const filters = queries.flatMap(enumFilters);
  check("en enumfilters", filters.length > 15, String(filters.length));
  const onbekendVeld = [...new Set(filters.filter((f) => !V23_ENUMS[f.veld]).map((f) => f.veld))];
  check("elk gefilterd enumveld staat in de momentopname", onbekendVeld.length === 0, onbekendVeld.join(", "));
  const ongeldig = filters.flatMap((f) => f.waarden.filter((w) => V23_ENUMS[f.veld] && !V23_ENUMS[f.veld].includes(w)).map((w) => `${f.veld} = ${w}`));
  check("geen enumwaarde die v23 niet kent", ongeldig.length === 0, [...new Set(ongeldig)].join("; "));
  check("in het bijzonder geen DISCOVERY in een query", !queries.some((q) => /'DISCOVERY'/.test(q)));

  console.log("Enumwaarden die via een constante in een query komen");
  {
    const m = bron.match(/const DISPLAY_IMAGE_FIELD_TYPES = \[([^\]]*)\]/);
    const waarden = m ? [...m[1].matchAll(/"([A-Z_]+)"/g)].map((x) => x[1]) : [];
    check("DISPLAY_IMAGE_FIELD_TYPES gevonden", waarden.length > 0);
    const fout = waarden.filter((w) => !V23_ENUMS["ad_group_ad_asset_view.field_type"].includes(w));
    check("DISPLAY_IMAGE_FIELD_TYPES zijn geldige AssetFieldType-waarden", fout.length === 0, fout.join(", "));
    // VIDEO_CAMPAIGN_TYPES leest opgeslagen campaign_type (ook oude DISCOVERY-rijen) en mag dus
    // DISCOVERY bevatten, maar hoort in geen query terecht te komen.
    check("VIDEO_CAMPAIGN_TYPES wordt niet in een query geplakt", !/\$\{[^}]*VIDEO_CAMPAIGN_TYPES/.test(bron));
    check("VIDEO_CAMPAIGN_TYPES leest oude DISCOVERY-rijen nog", VIDEO_CAMPAIGN_TYPES.includes("DISCOVERY"));
  }

  console.log("De poort van de wekelijkse laag (change_status)");
  {
    const poort = queries.find((q) => /FROM change_status/.test(q)) ?? "";
    const inQuery = enumFilters(poort).find((f) => f.veld === "change_status.resource_type")?.waarden ?? [];
    check("de change_status-vraag staat erin, met LIMIT", !!poort && /LIMIT \$\{WIJZIGINGSSTATUS_LIMIET\}/.test(poort));
    // NOT IN, niet IN (review stap "Weeklaag", punt 4): UNKNOWN en nieuwe soorten komen dan mee.
    check("de poort filtert met NOT IN op de soorten zonder eenheid", /change_status\.resource_type NOT IN/.test(poort) && JSON.stringify([...inQuery].sort()) === JSON.stringify([...WIJZIGINGSSOORTEN_ZONDER_EENHEID].sort()), `${inQuery} / ${WIJZIGINGSSOORTEN_ZONDER_EENHEID}`);
    check("geen soort waar een eenheid van afhangt in de NOT IN-lijst", !WIJZIGINGSSOORTEN_ZONDER_EENHEID.some((x) => WEKELIJKS_WIJZIGINGSSOORTEN.includes(x)));
    check("UNKNOWN staat niet in de NOT IN-lijst (komt dus terug)", !WIJZIGINGSSOORTEN_ZONDER_EENHEID.includes("UNKNOWN"));
    check("CHANGE_STATUS_SOORTEN_V23 is de momentopname van de referentie", JSON.stringify([...CHANGE_STATUS_SOORTEN_V23].sort()) === JSON.stringify([...V23_ENUMS["change_status.resource_type"]].sort()));
    check("elke soort van een eenheid bestaat in v23", WEKELIJKS_WIJZIGINGSSOORTEN.every((x) => V23_ENUMS["change_status.resource_type"].includes(x)), WEKELIJKS_WIJZIGINGSSOORTEN.join(","));
    // CHANGE_EVENT_SOORTEN komt via ${...} in de vraag, dus de algemene controle hierboven ziet hem niet.
    const ce = bron.match(/const CHANGE_EVENT_SOORTEN = `([^`]*)`/)?.[1] ?? "";
    const ceWaarden = [...ce.matchAll(/'([A-Z_]+)'/g)].map((x) => x[1]);
    check("CHANGE_EVENT_SOORTEN gevonden en geldig in v23", ceWaarden.length > 5 && ceWaarden.every((w) => V23_ENUMS["change_event.change_resource_type"].includes(w)), ceWaarden.join(","));
    check("de wijzigingsgeschiedenis vraagt ook AD (het signaal voor advertenties)", ceWaarden.includes("AD"));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
