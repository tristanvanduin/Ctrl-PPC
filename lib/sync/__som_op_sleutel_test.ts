// somOpSleutel en dedup houden een upsert vrij van dubbele sleutels (live 8 december 2026:
// google_ads_rsa_assets en google_ads_image_assets weigerden een blok op een dubbele sleutel).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__som_op_sleutel_test.ts
import { readFileSync } from "node:fs";
import { somOpSleutel, dedup } from "./orchestrator";

let passed = 0, failed = 0;
function check(label: string, cond: boolean): void {
  if (cond) passed += 1; else { failed += 1; console.error(`  FAIL  ${label}`); }
}

const rijen = [
  { client_id: "c", month: "2026-11-01", ad_id: "1", asset_id: "a", ad_group_name: "AG1", impressions: 10, clicks: 2, conversions: 0.5, cost: 1.25 },
  { client_id: "c", month: "2026-11-01", ad_id: "1", asset_id: "a", ad_group_name: "AG2", impressions: 5, clicks: 1, conversions: 0.25, cost: 0.5 },
  { client_id: "c", month: "2026-11-01", ad_id: "1", asset_id: "b", ad_group_name: "AG1", impressions: 7, clicks: 0, conversions: 0, cost: 0 },
];
const uit = somOpSleutel(rijen, ["client_id", "month", "ad_id", "asset_id"], ["impressions", "clicks", "conversions", "cost"]);
check("twee unieke sleutels", uit.length === 2);
const a = uit.find((r) => r.asset_id === "a")!;
check("metrics opgeteld", a.impressions === 15 && a.clicks === 3 && a.conversions === 0.75 && a.cost === 1.75);
check("overige velden van de eerste rij", a.ad_group_name === "AG1");
check("de invoer is niet aangepast", rijen[0].impressions === 10);
const sleutels = uit.map((r) => `${r.ad_id}|${r.asset_id}`);
check("geen dubbele sleutel", new Set(sleutels).size === sleutels.length);

const img = dedup([{ client_id: "c", ad_id: "1", asset_id: "x" }, { client_id: "c", ad_id: "1", asset_id: "x" }], ["client_id", "ad_id", "asset_id"]);
check("afbeeldingen: één rij per sleutel", img.length === 1);

const vid = somOpSleutel([
  { client_id: "c", campaign_id: "1", placement: "yt/x", month: "2026-12-01", impressions: 10, video_views: 3, cost: 1 },
  { client_id: "c", campaign_id: "1", placement: "yt/x", month: "2026-12-01", impressions: 5, video_views: 2, cost: 0.5 },
], ["client_id", "campaign_id", "placement", "month"], ["impressions", "clicks", "cost", "conversions", "conversions_value", "video_views"]);
check("videoplaatsingen: dubbele sleutel samengevoegd", vid.length === 1 && vid[0].impressions === 15 && vid[0].video_views === 5);
const bron = readFileSync("lib/sync/orchestrator.ts", "utf8");
check("orchestrator voegt videoplaatsingen samen op de unieke sleutel", /somOpSleutel\(\[\.\.\.videoPlacementsRaw, \.\.\.pmaxPlacementViewRaw\]/.test(bron));

console.log(`${passed} geslaagd, ${failed} gefaald`);
if (failed) process.exit(1);
