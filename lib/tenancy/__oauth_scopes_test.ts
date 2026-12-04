// Welke toestemming het product per platform vraagt.
//
// Het product leest alleen. Meta vroeg ook ads_management (beheren: campagnes aanmaken, budgetten
// wijzigen), terwijl niets in de codebase naar Meta schrijft. Een te ruime scope vergroot wat een
// gelekt token kan, en Meta's App Review vraagt per permissie een onderbouwing en een screencast
// van het gebruik; een permissie die het product niet gebruikt, komt daar niet door.
//
// Waar het platform geen alleen-lezen-scope heeft (Google Ads: adwords; Microsoft: msads.manage),
// legt deze test vast dat er niets BOVENOP wordt gevraagd.

import { OAUTH_PROVIDERS } from "./oauth-providers";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const scopes = (p: keyof typeof OAUTH_PROVIDERS, scheiding: string) =>
  OAUTH_PROVIDERS[p].scope.split(scheiding).map((s) => s.trim()).filter(Boolean).sort();

console.log("Meta");
const meta = scopes("meta", ",");
check("alleen ads_read", JSON.stringify(meta) === JSON.stringify(["ads_read"]), meta.join(","));
check("geen ads_management", !meta.includes("ads_management"));

console.log("\nLinkedIn");
const li = scopes("linkedin", ",");
check("r_ads en r_ads_reporting, verder niets",
  JSON.stringify(li) === JSON.stringify(["r_ads", "r_ads_reporting"]), li.join(","));
check("geen rw_ads", !li.includes("rw_ads"));

console.log("\nGoogle");
check("Google Ads: alleen adwords (er is geen alleen-lezen-scope)",
  JSON.stringify(scopes("google_ads", " ")) === JSON.stringify(["https://www.googleapis.com/auth/adwords"]));
check("GA4: alleen lezen", OAUTH_PROVIDERS.google_analytics.scope === "https://www.googleapis.com/auth/analytics.readonly");
check("Search Console: alleen lezen", OAUTH_PROVIDERS.search_console.scope === "https://www.googleapis.com/auth/webmasters.readonly");

console.log("\nMicrosoft");
check("msads.manage plus offline_access, verder niets",
  JSON.stringify(scopes("microsoft_ads", " ")) ===
  JSON.stringify(["https://ads.microsoft.com/msads.manage", "offline_access"].sort()),
  OAUTH_PROVIDERS.microsoft_ads.scope);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
