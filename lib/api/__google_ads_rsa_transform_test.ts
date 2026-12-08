// Test voor de RSA-sync-mappers. Deterministisch, geen IO.
// Draaien: npx tsx lib/api/__google_ads_rsa_transform_test.ts

import { mapRsaAssetApiRow, mapAdMetaApiRow, rsaAssetToDbRow, adMetaToDbRow, eenRijPerAd, type AdMetaApiResult } from "./google-ads-rsa-transform";

let passed = 0, failed = 0;
function assert(condition: boolean, label: string): void {
  if (condition) { passed += 1; } else { failed += 1; console.error(`  FAIL: ${label}`); }
}

// ── De camelCase-respons (REST-standaard) ──
const camelRow = {
  campaign: { name: "Search NL" },
  adGroup: { name: "Adgroup A" },
  adGroupAd: { ad: { id: "111" } },
  asset: { id: "222", textAsset: { text: "Same day shipment" } },
  adGroupAdAssetView: { fieldType: "HEADLINE", pinnedField: "HEADLINE_1", performanceLabel: "BEST" },
  metrics: { impressions: "12000", clicks: 300, conversions: 5.5, costMicros: 1234560 },
  segments: { month: "2026-06-01" },
};
const camel = mapRsaAssetApiRow(camelRow)!;
assert(camel.adId === "111" && camel.assetId === "222" && camel.month === "2026-06-01", "de camelCase-respons mapt de sleutels");
assert(camel.impressions === 12000 && camel.cost === 1.23456, "string-getallen parsen en micros delen door een miljoen");
assert(camel.pinnedField === "HEADLINE_1" && camel.performanceLabel === "BEST", "een echte pin en een bekend label blijven staan");

// ── De snake_case-variant vangt dezelfde velden ──
const snakeRow = {
  campaign: { name: "Search NL" },
  ad_group: { name: "Adgroup A" },
  ad_group_ad: { ad: { id: "111" } },
  asset: { id: "222", text_asset: { text: "Kop" } },
  ad_group_ad_asset_view: { field_type: "DESCRIPTION", pinned_field: "UNSPECIFIED", performance_label: "PINNED_WEIRD" },
  metrics: { impressions: 100, clicks: 1, conversions: 0, cost_micros: 500000 },
  segments: { month: "2026-05-01" },
};
const snake = mapRsaAssetApiRow(snakeRow)!;
assert(snake.fieldType === "DESCRIPTION" && snake.cost === 0.5, "de snake_case-respons mapt via dezelfde vangst");
assert(snake.pinnedField === null, "UNSPECIFIED-pin wordt null");
assert(snake.performanceLabel === "UNKNOWN", "een onbekend label valt terug op UNKNOWN (de tabel-check staat dat toe)");

// ── Weigeringen ──
assert(mapRsaAssetApiRow({ ...camelRow, adGroupAdAssetView: { fieldType: "SITELINK" } }) === null, "andere veldtypes dan HEADLINE en DESCRIPTION doen niet mee");
assert(mapRsaAssetApiRow({ ...camelRow, segments: {} }) === null, "zonder maand geen rij (verplichte sleutel)");
assert(mapRsaAssetApiRow({ ...camelRow, asset: { id: "222", textAsset: {} } }) === null, "zonder assettekst geen rij");

// ── Ad-meta ──
const meta = mapAdMetaApiRow({
  campaign: { name: "Search NL" },
  adGroup: { name: "Adgroup A" },
  adGroupAd: { status: "ENABLED", ad: { id: "111", type: "RESPONSIVE_SEARCH_AD", finalUrls: ["https://voorbeeld.nl/case", "https://voorbeeld.nl/alt"] } },
})!;
assert(meta.finalUrl === "https://voorbeeld.nl/case" && meta.status === "ENABLED" && meta.adType === "RESPONSIVE_SEARCH_AD", "de eerste final URL plus type en status mappen");
assert(mapAdMetaApiRow({ adGroupAd: { ad: { id: "112", finalUrls: [] } } })!.finalUrl === null, "een lege final_urls-lijst geeft null");
assert(mapAdMetaApiRow({ adGroupAd: { ad: {} } }) === null, "zonder ad-id geen meta-rij");

// ── De database-rijen ──
const dbAsset = rsaAssetToDbRow({ ...camel, conversions: 5.555 }, "klant-1");
assert(dbAsset.client_id === "klant-1" && dbAsset.field_type === "HEADLINE" && dbAsset.asset_text === "Same day shipment", "de asset-db-rij draagt de 020-kolomnamen");
assert(dbAsset.conversions === 5.56 && dbAsset.cost === 1.23 && dbAsset.impressions === 12000, "conversies en kosten ronden op twee decimalen, impressies op heel");
const dbMeta = adMetaToDbRow(meta, "klant-1");
assert(dbMeta.final_url === "https://voorbeeld.nl/case" && dbMeta.ad_id === "111", "de meta-db-rij draagt de 020-kolomnamen");

// ── Eén rij per ad (google_ads_ad_meta, sleutel client_id + ad_id; live 8 december 2026) ──
// FROM ad_group_ad geeft een rij per (ad group, ad). Dezelfde ad in twee ad groups gaf twee rijen met
// dezelfde sleutel in één upsert, en Postgres weigerde het hele blok.
{
  const r = (adId: string, campaignName: string, adGroupName: string, status: string | null, finalUrl: string | null): AdMetaApiResult =>
    ({ adId, campaignName, adGroupName, adType: "RESPONSIVE_SEARCH_AD", finalUrl, status });
  const invoer = [
    r("1", "Zoeken", "Groep B", "PAUSED", "https://voorbeeld.nl/a"),
    r("2", "Zoeken", "Groep X", "ENABLED", "https://voorbeeld.nl/x"),
    r("1", "Zoeken", "Groep A", "ENABLED", "https://voorbeeld.nl/a"),
    r("3", "Merk", "Groep Z", "PAUSED", null),
    r("3", "Merk", "Groep Y", "PAUSED", "https://voorbeeld.nl/y"),
    r("1", "Zoeken", "Groep C", "ENABLED", "https://voorbeeld.nl/a"),
  ];
  const uit = eenRijPerAd(invoer);
  assert(uit.length === 3 && new Set(uit.map((x) => x.adId)).size === 3, "eenRijPerAd: precies één rij per ad_id");
  assert(uit.map((x) => x.adId).join(",") === "1,2,3", "eenRijPerAd: volgorde van eerste voorkomen");
  const een = uit.find((x) => x.adId === "1")!;
  assert(een.status === "ENABLED" && een.adGroupName === "Groep A", "eenRijPerAd: actief wint van gepauzeerd, daarna de eerste op naam (vast)");
  assert(eenRijPerAd([...invoer].reverse()).find((x) => x.adId === "1")!.adGroupName === "Groep A", "eenRijPerAd: dezelfde keuze in een andere volgorde");
  const drie = uit.find((x) => x.adId === "3")!;
  assert(drie.adGroupName === "Groep Y" && drie.finalUrl === "https://voorbeeld.nl/y", "eenRijPerAd: gelijke status, de eerste op naam, met zijn final URL");
  const urlElders = eenRijPerAd([r("4", "K", "A", "ENABLED", null), r("4", "K", "B", "PAUSED", "https://voorbeeld.nl/b")])[0];
  assert(urlElders.adGroupName === "A" && urlElders.finalUrl === "https://voorbeeld.nl/b", "eenRijPerAd: een final URL uit een andere kopie gaat niet verloren");
  assert(eenRijPerAd([]).length === 0, "eenRijPerAd: leeg blijft leeg");
  const sleutels = uit.map((x) => adMetaToDbRow(x, "klant-1")).map((d) => `${d.client_id}|${d.ad_id}`);
  assert(new Set(sleutels).size === sleutels.length, "eenRijPerAd: geen dubbele (client_id, ad_id) in de db-rijen");
}

console.log(`\n=== Results: ${passed} passed, ${failed} failed ===\n`);
if (failed > 0) process.exit(1);
