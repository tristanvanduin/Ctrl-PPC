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

// De nieuwe opbouw: de koppen geparst, de zoekwoorden en de namen erbij.
const nieuw = buildProductContext({
  adCopyPhrases: tekstLijst(KOPPEN),
  keywords: ["alfanova leather sectional", "alfanova sofa", "alfanova recliner", "leather sectional sofa", "Alfanova BOF", "Sectionals", "Recliners", "Omega TOF Combined"],
});
check("nieuw: de woordenlijst is groot genoeg om bindend te zijn", productContextOmvang(nieuw) >= PRODUCTCONTEXT_MIN_FRASEN, String(productContextOmvang(nieuw)));
const termNieuw = assessSearchTermAgainstProductContext({ searchTerm: "alfanova leather sectional", campaignName: "Alfanova BOF", adGroupName: "Sectionals", clicks: 20, cost: 300, conversions: 0 }, nieuw);
check("nieuw: de eigen modelterm is relevant, geen uitsluitkandidaat", termNieuw.productContextStatus === "protected_relevant" || termNieuw.productContextStatus === "relevant", termNieuw.productContextStatus);
check("nieuw: de term mag niet uitgesloten worden", termNieuw.exclusionSafety !== "safe_to_exclude", termNieuw.exclusionSafety);
check("losse letters tellen niet als woordenschat", productContextOmvang(buildProductContext({ adCopyPhrases: ["a", "b", "c", "d"] })) === 0);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
