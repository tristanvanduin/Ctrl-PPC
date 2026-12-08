// De kern van een Google Ads API-fout staat vooraan en overleeft de opslag.
// Draaien: tsx --tsconfig ./tsconfig.json lib/api/__google_ads_fout_test.ts
//
// Live, 8 december 2026 (sync_runs 16c3493a): drie datasets faalden met "HTTP 400 INVALID_ARGUMENT" en
// verder niets, want de opgeslagen melding was op 300 tekens afgeknipt vóór de errorCode. Deze test
// houdt vast dat errorCode, Google-melding, veldpad en waarde in de opgeslagen kern staan, en dat de
// twee lezers van de volle melding (toegangsfout, veiligeGoogleFout) hem nog verstaan.

import { googleAdsHttpFout, googleAdsStroomFout, foutKern, statusKern, RUW_SCHEIDING } from "./google-ads-fout";
import { toegangsfout } from "../sync/toegangsfout";
import { veiligeGoogleFout } from "../tenancy/google-accountkeuze";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

// De vorm van de REST-API (camelCase), met een GoogleAdsFailure in details zoals in de v23-referentie:
// errors[] (errorCode, message, trigger, location.fieldPathElements) en requestId.
const FAILURE = "type.googleapis.com/google.ads.googleads.v23.errors.GoogleAdsFailure";
const enumFout = {
  error: {
    code: 400,
    message: "Request contains an invalid argument.",
    status: "INVALID_ARGUMENT",
    details: [{
      "@type": FAILURE,
      errors: [{
        errorCode: { queryError: "BAD_ENUM_CONSTANT" },
        message: "Error in campaign.advertising_channel_type: the value 'DISCOVERY' is not a valid enum constant.",
        trigger: { stringValue: "DISCOVERY" },
        location: { fieldPathElements: [{ fieldName: "query" }] },
      }],
      requestId: "abc123",
    }],
  },
};

function main() {
  console.log("HTTP-fout met GoogleAdsFailure");
  {
    const m = googleAdsHttpFout(400, JSON.stringify(enumFout, null, 2));
    check("voorvoegsel ongewijzigd", m.startsWith("Google Ads API error (400): "), m.slice(0, 60));
    const kern = foutKern(m);
    check("kern: status", kern.includes("INVALID_ARGUMENT"), kern);
    check("kern: errorCode als categorie.waarde", kern.includes("queryError.BAD_ENUM_CONSTANT"), kern);
    check("kern: de melding van Google", kern.includes("is not a valid enum constant"), kern);
    check("kern: het veldpad", kern.includes("[veld: query]"), kern);
    check("kern: de waarde die het veroorzaakte", kern.includes("[waarde: DISCOVERY]"), kern);
    check("kern: request-id", kern.includes("request-id abc123"), kern);
    check("kern zonder ruwe body", !kern.includes(RUW_SCHEIDING) && !kern.includes("@type"), kern);
    // De oude knip: 300 tekens. De kern moet daarbinnen de errorCode al hebben.
    check("de errorCode staat in de eerste 300 tekens", m.slice(0, 300).includes("queryError.BAD_ENUM_CONSTANT"), m.slice(0, 300));
    check("de ruwe body staat er nog achter (logs)", m.includes(RUW_SCHEIDING) && m.includes(FAILURE));
  }

  console.log("Meerdere fouten, veldpad met index, snake_case");
  {
    const body = JSON.stringify({ error: { code: 400, status: "INVALID_ARGUMENT", message: "x", details: [{
      "@type": FAILURE,
      request_id: "r9",
      errors: [
        { error_code: { queryError: "PROHIBITED_FIELD_COMBINATION_IN_SELECT_CLAUSE" }, message: "a", location: { field_path_elements: [{ field_name: "operations", index: 2 }, { field_name: "create" }] } },
        { errorCode: { queryError: "B" }, message: "b" },
        { errorCode: { queryError: "C" }, message: "c" },
        { errorCode: { queryError: "D" }, message: "d" },
      ],
    }] } });
    const kern = foutKern(googleAdsHttpFout(400, body));
    check("snake_case errorCode", kern.includes("queryError.PROHIBITED_FIELD_COMBINATION_IN_SELECT_CLAUSE: a"), kern);
    check("veldpad met index", kern.includes("[veld: operations[2].create]"), kern);
    check("hoogstens drie fouten, de rest geteld", kern.includes("queryError.C: c") && !kern.includes("queryError.D") && kern.includes("(+1 meer)"), kern);
    check("request_id in snake_case", kern.includes("request-id r9"), kern);
  }

  console.log("searchStream: de fout als array [{error}]");
  {
    const m = googleAdsHttpFout(400, JSON.stringify([enumFout]));
    check("ook uit een array gelezen", foutKern(m).includes("queryError.BAD_ENUM_CONSTANT"), foutKern(m));
  }

  console.log("Geen GoogleAdsFailure, geen JSON");
  {
    const zonder = foutKern(googleAdsHttpFout(500, JSON.stringify({ error: { code: 500, status: "INTERNAL", message: "Internal error encountered." } })));
    check("status en algemene melding", zonder === "Google Ads API error (500): INTERNAL Internal error encountered.", zonder);
    const html = foutKern(googleAdsHttpFout(502, "<html><body><h1>502 Bad Gateway</h1></body></html>"));
    check("HTML: tekst zonder tags", html.includes("502 Bad Gateway") && !html.includes("<h1>"), html);
    const tekst = googleAdsHttpFout(401, "Request is missing required authentication credential.");
    check("platte tekst blijft leesbaar", foutKern(tekst).includes("missing required authentication"), tekst);
  }

  console.log("Fout in de stroom (HTTP 200, laatste batch {error})");
  {
    const m = googleAdsStroomFout({ code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials.", details: [{ "@type": FAILURE, errors: [{ errorCode: { authenticationError: "CUSTOMER_NOT_FOUND" }, message: "No customer found for the provided customer id." }] }] });
    check("vorm (stream <code>): STATUS ...", m.startsWith("Google Ads API error (stream 401): UNAUTHENTICATED authenticationError.CUSTOMER_NOT_FOUND"), m);
    check("toegangsfout ziet CUSTOMER_NOT_FOUND (geen toegangsfout)", toegangsfout(m) === null, String(toegangsfout(m)));
    const zonderDetails = googleAdsStroomFout({ code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." });
    check("401 in de stroom blijft 'geweigerd'", toegangsfout(zonderDetails) === "geweigerd", zonderDetails);
  }

  console.log("De lezers van de volle melding");
  {
    const m401 = googleAdsHttpFout(401, JSON.stringify({ error: { code: 401, status: "UNAUTHENTICATED", message: "Request had invalid authentication credentials." } }));
    check("toegangsfout: HTTP 401 blijft 'geweigerd'", toegangsfout(m401) === "geweigerd", m401);
    check("toegangsfout: ook op de opgeslagen kern", toegangsfout(foutKern(m401)) === "geweigerd", foutKern(m401));
    const m403 = googleAdsHttpFout(403, JSON.stringify({ error: { code: 403, status: "PERMISSION_DENIED", message: "token GEHEIM", details: [{ "@type": FAILURE, errors: [{ errorCode: { authorizationError: "USER_PERMISSION_DENIED" }, message: "User doesn't have permission." }] }] } }));
    const veilig = veiligeGoogleFout(new Error(m403));
    check("veiligeGoogleFout leest code, status en errorCode nog", veilig === "Google Ads-fout 403 PERMISSION_DENIED USER_PERMISSION_DENIED", veilig);
    check("403 is geen toegangsfout", toegangsfout(m403) === null);
  }

  console.log("foutKern op andere meldingen");
  {
    check("zonder scheiding alleen begrensd", foutKern("x".repeat(700)).length === 500);
    check("korte melding ongewijzigd", foutKern("table: 1 chunk(s) mislukt") === "table: 1 chunk(s) mislukt");
    check("statusKern op iets anders dan een object", statusKern("nee") === "" && statusKern(null) === "");
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main();
