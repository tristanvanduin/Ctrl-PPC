// Voorstellen voor website en concurrenten (concurrent-voorstellen.ts): elke bron, geen domein raden, lege data, eigen
// merk eruit, en de verwijzing van Second Opinion #7 naar het invoerveld. Alle namen en domeinen zijn verzonnen.
// Draaien: tsx --tsconfig ./tsconfig.json lib/website/__concurrent_voorstellen_test.ts

import { domeinenInTekst, kaleTerm, maakVoorstellen, MAX_VOORSTELLEN, websiteVoorstel, type VoorstelInvoer } from "./concurrent-voorstellen";
import { vraagtOmConcurrenten } from "../second-opinion/concurrent-verwijzing";
import { vergelijkUsps } from "./usp-vergelijk";

let failed = 0;
function assert(cond: boolean, msg: string, detail = "") {
  if (!cond) { failed++; console.error("  ✗ " + msg + (detail ? `  ${detail}` : "")); } else { console.log("  ✓ " + msg); }
}

const leeg: VoorstelInvoer = { zoekwoorden: [], uitsluitingen: [], zoektermen: [], eindadressen: [], website: null, concurrenten: [] };
const eigenAds = [
  { final_url: "https://www.tuinwinkel.example/planten", status: "ENABLED" },
  { final_url: "https://www.tuinwinkel.example/potten", status: "ENABLED" },
  { final_urls: "[\"https://www.tuinwinkel.example/aanbieding?utm_source=x\"]" },
];

console.log("hulpjes:");
assert(kaleTerm(' [Groenrijk  Plus] ') === "groenrijk plus" && kaleTerm('"bladwerk"') === "bladwerk", "zoektype-tekens en spaties eraf");
assert(JSON.stringify(domeinenInTekst("bladwerk.nl review")) === JSON.stringify(["bladwerk.nl"]), "een adres in een tekst");
assert(domeinenInTekst("prijs 2.5 kilo").length === 0, "een getal met een punt is geen adres");
assert(domeinenInTekst("bol.com planten").length === 0, "een marktplaats is geen concurrent-adres");

console.log("website-adres:");
{
  const w = websiteVoorstel(eigenAds, null);
  assert(w?.domein === "tuinwinkel.example" && /3 van de 3 eindadressen/.test(w?.reden ?? ""), "hoofddomein uit de eindadressen, ook final_urls als JSON-string", JSON.stringify(w));
  assert(w?.url === "https://www.tuinwinkel.example/", "het adres op de host die de advertenties gebruiken (www), niet het kale hoofddomein (review 17 december)", JSON.stringify(w));
  assert(websiteVoorstel(eigenAds, "https://tuinwinkel.example/") === null, "geen voorstel als het al zo is opgegeven");
  assert(websiteVoorstel([{ final_url: "https://www.tuinwinkel.example/", status: "REMOVED" }], null) === null, "verwijderde advertenties tellen niet");
  assert(websiteVoorstel([], null) === null, "zonder eindadressen geen voorstel");
}

console.log("bron 1: zoekwoorden in een concurrentencampagne:");
{
  const v = maakVoorstellen({
    ...leeg, eindadressen: eigenAds,
    zoekwoorden: [
      { campaign_name: "NL - Concurrenten", ad_group_name: "Merken", keyword_text: "[groenrijk]", status: "ENABLED" },
      { campaign_name: "NL - Concurrenten", ad_group_name: "Merken", keyword_text: "\"groenrijk planten\"", status: "ENABLED" },
      { campaign_name: "NL - Concurrenten", ad_group_name: "Merken", keyword_text: "bladwerk", status: "ENABLED" },
      { campaign_name: "NL - Concurrenten", ad_group_name: "Merken", keyword_text: "tuinwinkel", status: "ENABLED" },
      { campaign_name: "NL - Generiek", ad_group_name: "Planten", keyword_text: "planten kopen", status: "ENABLED" },
      { campaign_name: "NL - Concurrenten", ad_group_name: "Oud", keyword_text: "weggeweest", status: "REMOVED" },
    ],
    zoektermen: [
      { search_term: "groenrijk openingstijden", clicks: 7 },
      { search_term: "groenrijk", clicks: 5 },
      { search_term: "groenrijkdom", clicks: 99 },
      { search_term: "planten kopen", clicks: 40 },
    ],
  });
  const g = v.concurrenten.find((c) => c.naam === "groenrijk");
  assert(!!g && g.domein === null, "naam uit het zoekwoord, ZONDER geraden domein", JSON.stringify(g));
  assert(!!g && /2 keer\)/.test(g.reden) && /komt 2 keer voor in de zoektermen, 12 klikken/.test(g.reden), "varianten samen; zoektermen op het hele woord, met klikken", g?.reden);
  assert(!v.concurrenten.some((c) => c.naam === "groenrijk planten"), "een variant is geen eigen voorstel");
  assert(!v.concurrenten.some((c) => c.naam === "tuinwinkel"), "het eigen merk (domeinlabel) valt weg");
  assert(!v.concurrenten.some((c) => c.naam === "planten kopen"), "een gewoon zoekwoord buiten een concurrentencampagne is geen voorstel");
  assert(!v.concurrenten.some((c) => c.naam === "weggeweest"), "een verwijderd zoekwoord telt niet");
  assert(v.concurrenten[0]?.naam === "groenrijk", "de volgorde volgt de klikken");
  assert(v.geenVoorstellen === null, "met voorstellen geen lege uitleg");
}

console.log("bron 2 en 3: uitsluitingen (lijst en adres):");
{
  const v = maakVoorstellen({
    ...leeg, eindadressen: eigenAds,
    uitsluitingen: [
      { level: "shared_set", list_name: "Concurrenten uitsluiten", campaign_name: null, ad_group_name: null, keyword_text: "plantenparadijs" },
      { level: "campaign", list_name: null, campaign_name: "NL - Generiek", ad_group_name: null, keyword_text: "bladwerk.nl" },
      { level: "campaign", list_name: null, campaign_name: "NL - Generiek", ad_group_name: null, keyword_text: "gratis" },
      { level: "campaign", list_name: null, campaign_name: "NL - Generiek", ad_group_name: null, keyword_text: "tuinwinkel.example" },
    ],
    zoektermen: [{ search_term: "www.bladwerk.nl", clicks: 3 }],
  });
  const p = v.concurrenten.find((c) => c.naam === "plantenparadijs");
  assert(!!p && p.domein === null && /uitsluiting in een concurrentenlijst \(1 keer\)/.test(p.reden), "uitsluiting in een concurrentenlijst: naam zonder domein", JSON.stringify(p));
  const b = v.concurrenten.find((c) => c.domein === "bladwerk.nl");
  assert(!!b && b.naam === "bladwerk" && /letterlijk in een uitsluitingszoekwoord/.test(b.reden) && /1 keer voor in de zoektermen, 3 klikken/.test(b.reden), "een adres in een uitsluiting geeft het domein, met bewijs", JSON.stringify(b));
  assert(!v.concurrenten.some((c) => c.naam === "gratis"), "een gewone uitsluiting buiten een concurrentenlijst is geen voorstel");
  assert(!v.concurrenten.some((c) => c.domein === "tuinwinkel.example"), "het eigen domein is nooit een voorstel");
}

console.log("bron 3: een adres in een zoekterm, en een naam die zo zijn domein krijgt:");
{
  const v = maakVoorstellen({
    ...leeg, website: "https://tuinwinkel.example/",
    zoekwoorden: [{ campaign_name: "Competitors", ad_group_name: "A", keyword_text: "groeihuis", status: "ENABLED" }],
    zoektermen: [{ search_term: "groeihuis.be retour", clicks: 2 }],
  });
  const g = v.concurrenten.find((c) => c.naam === "groeihuis");
  assert(!!g && g.domein === "groeihuis.be" && /letterlijk in een zoekterm/.test(g.reden), "domein alleen met bewijs uit de data", JSON.stringify(v.concurrenten));
  assert(v.concurrenten.length === 1, "naam en adres zijn één voorstel");
}

console.log("review 17 december 2026: een los adres is geen concurrentensignaal:");
{
  const v = maakVoorstellen({
    ...leeg, eindadressen: eigenAds,
    zoekwoorden: [{ campaign_name: "Concurrenten", ad_group_name: "Merken", keyword_text: "[groenrijk]", status: "ENABLED" }],
    zoektermen: [
      { search_term: "beoordeelsite.example klant", clicks: 80 },
      { search_term: "gmail.com", clicks: 60 },
      { search_term: "groenrijk", clicks: 2 },
    ],
  });
  const namen = v.concurrenten.map((c) => c.naam);
  assert(namen[0] === "groenrijk", "een naam uit een concurrentencampagne staat boven een adres met meer klikken", JSON.stringify(namen));
  assert(!v.concurrenten.some((c) => c.domein === "gmail.com"), "een mailaanbieder is nooit een voorstel", JSON.stringify(namen));
  const los = v.concurrenten.find((c) => c.domein === "beoordeelsite.example");
  assert(!!los && /ga na of dit een concurrent is/.test(los.reden), "een los adres staat er hoogstens onderaan, met de waarschuwing in de reden", JSON.stringify(los));
  // Zes namen met een signaal: een los adres verdringt er geen een.
  const vol = maakVoorstellen({
    ...leeg,
    zoekwoorden: Array.from({ length: 6 }, (_, i) => ({ campaign_name: "Conquest", ad_group_name: null, keyword_text: `merk${String.fromCharCode(97 + i)}x`, status: "ENABLED" })),
    zoektermen: [{ search_term: "beoordeelsite.example", clicks: 500 }],
  });
  assert(vol.concurrenten.length === MAX_VOORSTELLEN && !vol.concurrenten.some((c) => c.domein === "beoordeelsite.example"), "met zes echte voorstellen valt het losse adres weg");
}

console.log("review 17 december 2026: geen domein via een woordovereenkomst:");
{
  const v = maakVoorstellen({
    ...leeg,
    zoekwoorden: [{ campaign_name: "Concurrenten", ad_group_name: "Merken", keyword_text: "[kas]", status: "ENABLED" }],
    uitsluitingen: [{ level: "campaign", list_name: "algemeen", campaign_name: null, ad_group_name: null, keyword_text: "kas-xl.example" }],
  });
  const kas = v.concurrenten.find((c) => c.naam === "kas");
  assert(!!kas && kas.domein === null, "\"kas\" krijgt het domein kas-xl.example NIET (niets koppelt die twee)", JSON.stringify(v.concurrenten));
  const xl = v.concurrenten.find((c) => c.domein === "kas-xl.example");
  assert(!!xl && xl.naam === "kas-xl" && !/staat als zoekwoord in een concurrentencampagne/.test(xl.reden), "het adres staat apart, zonder de telling van de concurrentencampagne", JSON.stringify(xl));
  // Dezelfde naam (compact gelijk) koppelt wel: "kas xl" in de campagne en kas-xl.example in een zoekterm.
  const zelfde = maakVoorstellen({
    ...leeg,
    zoekwoorden: [{ campaign_name: "Concurrenten", ad_group_name: "Merken", keyword_text: "kas xl", status: "ENABLED" }],
    zoektermen: [{ search_term: "kas-xl.example", clicks: 1 }],
  });
  assert(zelfde.concurrenten.length === 1 && zelfde.concurrenten[0].domein === "kas-xl.example", "dezelfde naam: wel één voorstel met het domein", JSON.stringify(zelfde.concurrenten));
}

console.log("al opgegeven, maximum, lege data:");
{
  const v = maakVoorstellen({ ...leeg, concurrenten: ["https://bladwerk.nl/"], uitsluitingen: [{ list_name: "Competitor brands", campaign_name: null, ad_group_name: null, keyword_text: "bladwerk.nl" }] });
  assert(v.concurrenten.length === 0, "een al opgegeven concurrent komt niet terug als voorstel");
  const veel = maakVoorstellen({ ...leeg, zoekwoorden: Array.from({ length: 12 }, (_, i) => ({ campaign_name: "Conquest", ad_group_name: null, keyword_text: `merk${String.fromCharCode(97 + i)}x`, status: "ENABLED" })) });
  assert(veel.concurrenten.length === MAX_VOORSTELLEN, `hoogstens ${MAX_VOORSTELLEN} voorstellen`);
  const niets = maakVoorstellen(leeg);
  assert(niets.concurrenten.length === 0 && niets.website === null && /nog geen zoekwoorden, uitsluitingen of zoektermen/.test(niets.geenVoorstellen ?? ""), "zonder data: geen voorstellen, en dat gezegd", niets.geenVoorstellen ?? "");
  const geenBron = maakVoorstellen({ ...leeg, zoekwoorden: [{ campaign_name: "Generiek", ad_group_name: "x", keyword_text: "planten", status: "ENABLED" }], zoektermen: [{ search_term: "planten", clicks: 4 }] });
  assert(geenBron.concurrenten.length === 0 && /geen concurrentencampagne/.test(geenBron.geenVoorstellen ?? ""), "data zonder bron: geen voorstellen, met de reden");
}

console.log("Second Opinion #7 verwijst naar het invoerveld:");
{
  const usps = { punt: 8 as const, score: "goed" as const, toelichting: "", bewijs: [] };
  const geen = vergelijkUsps({ klant: [], concurrenten: [], usps });
  const een = vergelijkUsps({ klant: [], concurrenten: [{ url: "https://bladwerk.nl/", feiten: null, reden: null }], usps });
  assert(vraagtOmConcurrenten({ templateId: 7, score: "Niet beoordeeld", comments: geen.toelichting }), "#7 zonder concurrenten: verwijzing", geen.toelichting);
  assert(vraagtOmConcurrenten({ templateId: 7, score: "Niet beoordeeld", comments: een.toelichting }), "#7 met één concurrent: verwijzing", een.toelichting);
  assert(!vraagtOmConcurrenten({ templateId: 8, score: "Niet beoordeeld", comments: geen.toelichting }), "een ander punt: geen verwijzing");
  assert(!vraagtOmConcurrenten({ templateId: 7, score: "Voldoende", comments: geen.toelichting }), "een beoordeeld #7: geen verwijzing");
  assert(!vraagtOmConcurrenten({ templateId: 7, score: "Niet beoordeeld", comments: "Niet beoordeeld: de website is nog niet gemeten (website-analyse)." }), "#7 zonder meting om een andere reden: geen verwijzing");
}

if (failed > 0) { console.error(`\n${failed} gefaald`); process.exit(1); }
console.log("\nAlle voorstellen-tests groen.");
