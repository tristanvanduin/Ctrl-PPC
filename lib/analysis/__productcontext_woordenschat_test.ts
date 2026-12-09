// Test: de woordenschat van de productcontext voor de zoektermen (foutenlijst #60).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__productcontext_woordenschat_test.ts
//
// 8 december: buildProductContext kreeg geen zoekwoorden, en de koppen (in de database een jsonb-STRING)
// werden als array gespreid, wat losse tekens gaf die tokenize weggooide. De woordenlijst was leeg, een
// eigen modelterm (hier het nepmerk "alfanova leather sectional") kwam op REVIEW_FIRST, en de buckets
// heetten toch "bindend". Nep-data in die vorm; zonder de reparatie falen de checks hieronder.

import {
  assessSearchTermAgainstProductContext, buildProductContext, productContextOmvang, tekstLijst, PRODUCTCONTEXT_MIN_FRASEN,
} from "./product-context";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// Zo staan de koppen in ads_creative_performance: een JSON-tekst, geen array.
const KOPPEN = JSON.stringify(["Alfanova Leather Sectionals", "Free White Glove Delivery", "Visit Our Showroom"]);
check("tekstLijst parset een jsonb-string met een array", JSON.stringify(tekstLijst(KOPPEN)) === JSON.stringify(["Alfanova Leather Sectionals", "Free White Glove Delivery", "Visit Our Showroom"]));
check("tekstLijst laat een echte array en een losse tekst heel", tekstLijst(["a b", "c d"]).length === 2 && tekstLijst("losse tekst").length === 1 && tekstLijst(null).length === 0);
check("tekstLijst: de lege lijst '[]' is leeg", tekstLijst("[]").length === 0);

// De oude opbouw: de string gespreid, geen zoekwoorden.
const oud = buildProductContext({ adCopyPhrases: [...(KOPPEN as unknown as string[])] });
check("oud: de woordenlijst is (vrijwel) leeg", productContextOmvang(oud) < PRODUCTCONTEXT_MIN_FRASEN, String(productContextOmvang(oud)));
const termOud = assessSearchTermAgainstProductContext({ searchTerm: "alfanova leather sectional", campaignName: "Alfanova BOF", adGroupName: "Sectionals", clicks: 20, cost: 300, conversions: 0 }, oud);
check("oud: een eigen modelterm komt op REVIEW_FIRST", termOud.productContextStatus === "review_first", termOud.productContextStatus);

// De nieuwe opbouw: de koppen geparst, de zoekwoorden erbij (namen niet: review B2).
const ZOEKWOORDEN = [
  "alfanova leather sectional", "alfanova sofa", "alfanova recliner", "leather sectional sofa", "leather recliner chair",
  "italian leather sofa", "modern sectional", "reclining loveseat", "leather sleeper sofa", "power recliner",
  "alfanova loveseat", "leather ottoman",
];
const nieuw = buildProductContext({ adCopyPhrases: tekstLijst(KOPPEN), keywords: ZOEKWOORDEN, minFrasenVoorUitsluiten: PRODUCTCONTEXT_MIN_FRASEN });
check("nieuw: de woordenlijst is groot genoeg om bindend te zijn", productContextOmvang(nieuw) >= PRODUCTCONTEXT_MIN_FRASEN, String(productContextOmvang(nieuw)));
const termNieuw = assessSearchTermAgainstProductContext({ searchTerm: "alfanova leather sectional", campaignName: "Alfanova BOF", adGroupName: "Sectionals", clicks: 20, cost: 300, conversions: 0 }, nieuw);
check("nieuw: de eigen modelterm is relevant, geen uitsluitkandidaat", termNieuw.productContextStatus === "protected_relevant" || termNieuw.productContextStatus === "relevant", termNieuw.productContextStatus);
check("nieuw: de term mag niet uitgesloten worden", termNieuw.exclusionSafety !== "safe_to_exclude", termNieuw.exclusionSafety);

// Review B2: de omvang telde de bigrammen en trigrammen mee. Drie campagnenamen (de oude route stopte ze
// in de zoekwoorden) haalden zo de grens, de buckets heetten "bindend" op woorden als shopping, usa en oct,
// en een term van twee woorden zonder overlap werd SAFE_TO_EXCLUDE.
const NAMEN = ["Shopping | Alfanova - USA | Oct 2021", "Search | Omega Recliners - USA | Brand Exact", "PMax | Alfanova Sectionals - USA | Feed Only"];
const namen = buildProductContext({ keywords: NAMEN, minFrasenVoorUitsluiten: PRODUCTCONTEXT_MIN_FRASEN });
check("alleen namen: drie hele frasen, niet bindend", productContextOmvang(namen) === 3 && productContextOmvang(namen) < PRODUCTCONTEXT_MIN_FRASEN, String(productContextOmvang(namen)));
const vreemd = assessSearchTermAgainstProductContext({ searchTerm: "garden hose reel", campaignName: "Campagne X", adGroupName: "Groep Y", clicks: 10, cost: 40, conversions: 0 }, namen);
check("alleen namen: geen SAFE_TO_EXCLUDE op een term zonder overlap", vreemd.exclusionSafety !== "safe_to_exclude" && vreemd.soldByClient !== false, `${vreemd.exclusionSafety} ${vreemd.soldByClient}`);
// Tegenvoorbeeld: met een woordenlijst boven de grens mag dezelfde term wel uitgesloten worden.
const ruimVreemd = assessSearchTermAgainstProductContext({ searchTerm: "garden hose reel", campaignName: "Campagne X", adGroupName: "Groep Y", clicks: 10, cost: 40, conversions: 0 }, nieuw);
check("tegenvoorbeeld: met een volle woordenlijst is een term zonder overlap 'niet verkocht'", ruimVreemd.soldByClient === false, `${ruimVreemd.exclusionSafety} ${ruimVreemd.soldByClient}`);
// Zonder grens (de zoektermroute): ongewijzigd, elke niet-lege context telt.
const zonderGrens = assessSearchTermAgainstProductContext({ searchTerm: "garden hose reel", campaignName: "Campagne X", adGroupName: "Groep Y", clicks: 10, cost: 40, conversions: 0 }, buildProductContext({ keywords: NAMEN }));
check("zonder grens: het oude gedrag (de zoektermroute)", zonderGrens.soldByClient === false);
check("losse letters tellen niet als woordenschat", productContextOmvang(buildProductContext({ adCopyPhrases: ["a", "b", "c", "d"] })) === 0);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
