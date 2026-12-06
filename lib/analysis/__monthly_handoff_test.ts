// De overdracht van de maandanalyse naar weekly en bi-weekly.
// Draaien: npx tsx lib/analysis/__monthly_handoff_test.ts
//
// De bi-weekly kreeg het narratieve deliverable-document ongetruncateerd in de system prompt van
// alle vier zijn stappen, terwijl structured_monthly_v2 de hypotheses al als velden draagt. De
// weekly kreeg helemaal niets. Deze test bewaakt de drie dingen die daarbij mis kunnen gaan:
// dat de gestructureerde bron wordt gebruikt als hij er is, dat de terugval eerlijk gelabeld is,
// en dat "geen maandanalyse" niet stilzwijgend als "geen bijzonderheden" leest.

import { buildMonthlyHandoff, buildOpenPointsBlock } from "./monthly-handoff";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const STRUCTURED = JSON.stringify({
  final_sop: {
    primary_thread: "Non-brand search verliest efficiëntie",
    root_cause: "Zoektermen verbreed na de match-type-wijziging in juni",
    recommendations: [{ title: "Uitsluitingslijst aanscherpen op generieke termen" }, { title: "tROAS terug naar 380%" }],
  },
  operating_detail: {
    hypotheses_and_next_month_proof: [
      {
        hypothesis_number: 1, route: "containment",
        hypothesis: "Met een strakkere uitsluitingslijst verwachten we de CPA met 15% te zien dalen",
        why_we_think_this: "38% van de spend ging naar termen zonder enige conversie",
        success_next_month: "CPA onder €60 en wasted spend onder €400",
      },
      {
        hypothesis_number: 2, route: "scale",
        hypothesis: "Met tROAS op 380% verwachten we het volume te behouden bij een betere marge",
        why_we_think_this: "De huidige 300% laat conversies binnen die onder de marge liggen",
        success_next_month: "ROAS boven 3,8 bij gelijk conversievolume",
      },
    ],
  },
});

console.log("De gestructureerde bron wordt gebruikt als hij er is");
{
  const h = buildMonthlyHandoff({ structured: STRUCTURED, analysisDate: "2026-08-01", cadans: "biweekly" });
  check("bron is structured", h.bron === "structured", h.bron);
  check("beide hypotheses zijn meegenomen", h.aantalHypotheses === 2, String(h.aantalHypotheses));
  check("de hoofdlijn staat erin", h.tekst.includes("Non-brand search verliest efficiëntie"));
  check("de oorzaak staat erin", h.tekst.includes("match-type-wijziging"));
  check("de datum van de maandanalyse staat erin", h.tekst.includes("2026-08-01"));
  check("het succescriterium staat erin", h.tekst.includes("CPA onder €60"));
  check("de aanbevelingen staan erin", h.tekst.includes("tROAS terug naar 380%"));
  // Zonder deze regel leest de overdracht als een lijst nieuwe bevindingen in plaats van als
  // materiaal om tegen te toetsen -- precies de verwarring die de bi-weekly moet vermijden.
  check("het is expliciet geen nieuwe bevinding", h.tekst.includes("geen nieuwe bevindingen"));
}

console.log("\nDe weekly krijgt een kortere vorm dan de bi-weekly");
{
  const bi = buildMonthlyHandoff({ structured: STRUCTURED, analysisDate: "2026-08-01", cadans: "biweekly" });
  const wk = buildMonthlyHandoff({ structured: STRUCTURED, analysisDate: "2026-08-01", cadans: "weekly" });
  check("de weekly-vorm is korter", wk.tekst.length < bi.tekst.length, `${wk.tekst.length} vs ${bi.tekst.length}`);
  check("de weekly krijgt de hoofdlijn wel", wk.tekst.includes("Non-brand search verliest efficiëntie"));
  // De weekly is expliciet "geen diepe analyse". Kreeg hij de onderbouwing en de succescriteria,
  // dan gaat hij de maandanalyse overdoen -- wat zijn eigen preambule verbiedt.
  check("de weekly krijgt de onderbouwing niet", !wk.tekst.includes("38% van de spend"));
  check("de weekly krijgt de succescriteria niet", !wk.tekst.includes("CPA onder €60"));
  check("de weekly krijgt de aanbevelingen niet", !wk.tekst.includes("tROAS terug naar 380%"));
  check("de weekly wordt afgeremd", wk.tekst.includes("laat het dan met rust"));
}

console.log("\nDe narratieve terugval is als terugval herkenbaar");
{
  const h = buildMonthlyHandoff({ structured: null, narratief: "# Maandanalyse\nVan alles.", analysisDate: "2026-07-01", cadans: "biweekly" });
  check("bron is narratief", h.bron === "narratief", h.bron);
  check("het label staat er hardop bij", h.tekst.includes("NARRATIEVE TERUGVAL"));
  check("geen hypotheses geteld", h.aantalHypotheses === 0);
  check("de tekst zelf gaat mee", h.tekst.includes("Van alles."));
}
{
  // Kapotte JSON telt als afwezig, niet als leeg blok.
  const h = buildMonthlyHandoff({ structured: "{niet eens json", narratief: "iets", cadans: "biweekly" });
  check("kapotte JSON valt terug", h.bron === "narratief", h.bron);
}
{
  // Een structured-rij zonder diagnose én zonder hypotheses draagt niets om tegen te toetsen;
  // dan is het verhaal eerlijker dan een blok met lege kopjes.
  const leeg = JSON.stringify({ final_sop: {}, operating_detail: { hypotheses_and_next_month_proof: [] } });
  const h = buildMonthlyHandoff({ structured: leeg, narratief: "de lopende tekst", cadans: "biweekly" });
  check("lege structured valt terug op narratief", h.bron === "narratief", h.bron);
}

console.log("\nEen heel lang narratief wordt begrensd");
{
  const lang = "x".repeat(20000);
  const h = buildMonthlyHandoff({ structured: null, narratief: lang, cadans: "biweekly" });
  check("afgekapt", h.tekst.length < 9000, String(h.tekst.length));
  check("en dat wordt gemeld", h.tekst.includes("afgekapt"));
}

console.log("\nGeen maandanalyse leest niet als geen bijzonderheden");
{
  const h = buildMonthlyHandoff({ structured: null, narratief: null, cadans: "biweekly" });
  check("bron is geen", h.bron === "geen", h.bron);
  check("de vergelijking wordt expliciet verboden", h.tekst.includes("die vergelijking bestaat niet"));
  // Het oude gedrag was: "Voer de analyse uit op basis van de data zonder referentie aan eerdere
  // bevindingen" -- een uitnodiging om de maandanalyse over te doen.
  check("er staat geen uitnodiging om het zelf maar te doen", !h.tekst.toLowerCase().includes("zonder referentie"));
}

console.log("\nOpenstaande punten van de vorige runs");
{
  const rijen = [
    { hypothesis: "Zoekterm 'gratis' uitsluiten", measurement_metric: "wasted spend", expected_result: "-€200/week", analysis_date: "2026-08-10", status: "open" },
    { hypothesis: "Afgerond punt", status: "done" },
    { hypothesis: "Nog een open punt", analysis_date: "2026-08-17", status: null },
  ];
  const blok = buildOpenPointsBlock(rijen);
  check("alleen open punten", blok.includes("Zoekterm 'gratis'") && blok.includes("Nog een open punt") && !blok.includes("Afgerond punt"));
  check("met datum", blok.includes("[2026-08-10]"));
  check("met meetlat", blok.includes("meet op wasted spend"));
  // Dit is het hele punt van het blok: herhaling moet als herhaling worden gemeld.
  check("de instructie vraagt om 'aanhoudend'", blok.includes("AANHOUDEND"));
  check("geen open punten geeft geen blok", buildOpenPointsBlock([{ hypothesis: "x", status: "done" }]) === "");
  check("lege lijst geeft geen blok", buildOpenPointsBlock([]) === "");
}
{
  // Herstelronde: een nieuwe run zet de open punten van de vorige op "vervangen". Las dit blok
  // alleen open, dan zag het model nog een run terug en was "sinds wanneer" weg.
  const rijen = [
    { hypothesis: "Sluit 'gratis kas bouwen' uit", analysis_date: "2026-08-31", status: "open" },
    { hypothesis: "Sluit 'gratis kas bouwen' uit", analysis_date: "2026-08-24", status: "vervangen" },
    { hypothesis: "Sluit  'gratis kas bouwen' uit", analysis_date: "2026-08-17", status: "vervangen" },
    { hypothesis: "Pauzeer demo3", analysis_date: "2026-08-24", status: "vervangen" },
    { hypothesis: "Verhoog budget NL", analysis_date: "2026-08-17", status: "afgewezen" },
  ];
  const blok = buildOpenPointsBlock(rijen);
  check("een terugkerend punt draagt zijn eerste datum", blok.includes("[sinds 2026-08-17, 3 runs, laatst 2026-08-31] Sluit 'gratis kas bouwen' uit"), blok);
  check("en staat er een keer", (blok.match(/gratis kas bouwen/g) ?? []).length === 1);
  check("een vervangen punt dat niet terugkwam blijft zichtbaar, met die kanttekening", blok.includes("Pauzeer demo3") && blok.includes("in de laatste run niet meer genoemd"));
  check("een afgewezen punt niet", !blok.includes("Verhoog budget NL"));
  check("wat nog open staat komt eerst", blok.indexOf("gratis kas") < blok.indexOf("demo3"));
}
{
  const veel = Array.from({ length: 20 }, (_, i) => ({ hypothesis: `punt ${i}`, status: "open" }));
  const blok = buildOpenPointsBlock(veel, 5);
  check("begrensd op het maximum", (blok.match(/^- /gm) ?? []).length === 5);
  check("de rest wordt geteld, niet verzwegen", blok.includes("nog 15 andere"));
}

{
  // Ernst binnen dezelfde datum (6 december 2026): de open punten van een run delen een datum, en de
  // volgorde van invoegen bepaalde wat in de eerste maxItems viel.
  const zelfdeDag = [
    { hypothesis: "licht punt", analysis_date: "2026-12-06", status: "open", ice_impact: 3, ice_total: "4" },
    { hypothesis: "zwaar punt", analysis_date: "2026-12-06", status: "open", ice_impact: 9, ice_total: "8.3" },
    { hypothesis: "middel punt", analysis_date: "2026-12-06", status: "open", ice_impact: 6, ice_total: "7" },
    { hypothesis: "gelijk, hoger totaal", analysis_date: "2026-12-06", status: "open", ice_impact: 6, ice_total: "7.7" },
  ];
  const blok = buildOpenPointsBlock(zelfdeDag, 3);
  const volgorde = ["zwaar punt", "gelijk, hoger totaal", "middel punt"].map((t) => blok.indexOf(t));
  check("open: hoogste impact eerst, bij gelijke impact het hoogste totaal", volgorde.every((i, j) => i >= 0 && (j === 0 || volgorde[j - 1] < i)), blok);
  check("het lichtste punt valt buiten het maximum", !blok.includes("licht punt") && blok.includes("nog 1 andere"));

  const gemengd = buildOpenPointsBlock([
    { hypothesis: "oud zwaar vervangen", analysis_date: "2026-11-01", status: "vervangen", ice_impact: 10, ice_total: 10 },
    { hypothesis: "recent licht vervangen", analysis_date: "2026-11-29", status: "vervangen", ice_impact: 2, ice_total: 2 },
    { hypothesis: "open licht", analysis_date: "2026-12-06", status: "open", ice_impact: 1, ice_total: 1 },
  ]);
  check("open gaat altijd voor, ook licht voor zwaar vervangen", gemengd.indexOf("open licht") < gemengd.indexOf("oud zwaar"));
  check("vervangen: recentheid voor ernst", gemengd.indexOf("recent licht vervangen") < gemengd.indexOf("oud zwaar vervangen"));
  const zonderIce = buildOpenPointsBlock([{ hypothesis: "a", status: "open" }, { hypothesis: "b", status: "open", ice_impact: null, ice_total: "x" }]);
  check("zonder ICE geen fout, invoegvolgorde blijft", zonderIce.indexOf("- a") < zonderIce.indexOf("- b"), zonderIce);
}

{
  // Herformuleringen van hetzelfde punt (echte demo-teksten, 6 december 2026) worden een punt.
  const her = buildOpenPointsBlock([
    { hypothesis: "Het vervangen of herzien van Static Banner C verbetert de advertentiekwaliteitsscore en verlaagt de CPM.", analysis_date: "2026-12-06", status: "open", ice_impact: 5 },
    { hypothesis: "Het herzien of vervangen van Static Banner C verbetert de quality ranking in de veiling en verlaagt de CPM.", analysis_date: "2026-11-29", status: "vervangen", ice_impact: 5 },
    { hypothesis: "Het bevriezen van verdere budgetverhogingen op GRA | Awareness US voorkomt overbesteding totdat de conversiedata klopt.", analysis_date: "2026-12-06", status: "open", ice_impact: 6 },
    { hypothesis: "Het bevriezen van het budget voor GRA | Awareness US voorkomt extra spend op basis van mogelijk onjuiste conversiedata.", analysis_date: "2026-11-22", status: "vervangen", ice_impact: 6 },
    { hypothesis: "Het monitoren van de frequency van GRT | Awareness EU voorkomt ad fatigue voordat de alarmdrempel bereikt wordt.", analysis_date: "2026-12-06", status: "open", ice_impact: 4 },
    { hypothesis: "Het monitoren en eventueel roteren van Hero Video A voorkomt verdere creative fatigue bij een stijgende frequency.", analysis_date: "2026-12-06", status: "open", ice_impact: 4 },
  ]);
  check("herformulering: een regel per punt, met de eerste datum", (her.match(/Static Banner C/g) ?? []).length === 1 && her.includes("[sinds 2026-11-29, 2 runs, laatst 2026-12-06] Het vervangen of herzien van Static Banner C"), her);
  check("ook bij GRA | Awareness US", (her.match(/GRA \| Awareness US/g) ?? []).length === 1 && her.includes("sinds 2026-11-22, 2 runs"));
  check("verschillende entiteiten blijven apart (Hero Video A naast GRT | Awareness EU)", her.includes("Hero Video A") && her.includes("GRT | Awareness EU"));
  // Review 6 december: twee punten uit dezelfde run met dezelfde zinsbouw blijven twee punten.
  const zelfdeRun = buildOpenPointsBlock([
    { hypothesis: "Het exact uitsluiten van zoekterm 'gratis kas bouwen' in GRT | Search | NL stopt verspilling op niet-converterend verkeer.", analysis_date: "2026-12-06", status: "open", ice_impact: 6 },
    { hypothesis: "Het exact uitsluiten van zoekterm 'hydroponics diy home' in GRT | Search | NL stopt verspilling op niet-converterend verkeer.", analysis_date: "2026-12-06", status: "open", ice_impact: 9 },
  ]);
  check("zelfde run: beide zoektermen blijven staan, de zwaarste eerst", zelfdeRun.includes("gratis kas bouwen") && zelfdeRun.indexOf("hydroponics") < zelfdeRun.indexOf("gratis kas"), zelfdeRun);
  // ... en over runs heen niet als de namen verschillen.
  const andereNaam = buildOpenPointsBlock([
    { hypothesis: "Pauzeer Static Banner C in GRT | Awareness EU om de CPM te verlagen en het budget te verschuiven.", analysis_date: "2026-12-06", status: "open", ice_impact: 5 },
    { hypothesis: "Pauzeer Hero Video A in GRT | Awareness EU om de CPM te verlagen en het budget te verschuiven.", analysis_date: "2026-11-29", status: "vervangen", ice_impact: 5 },
  ]);
  check("andere creative, andere week: twee punten", andereNaam.includes("Static Banner C") && andereNaam.includes("Hero Video A"), andereNaam);
  // De ernst van de getoonde rij, niet van een oude variant.
  const ernstGetoond = buildOpenPointsBlock([
    { hypothesis: "Het valideren van de conversietracking van Gids Downloads herstelt betrouwbare leadcijfers in de rapportage.", analysis_date: "2026-12-06", status: "open", ice_impact: 7 },
    { hypothesis: "Onderzoek naar de reconciliatie tussen account- en campagneniveau herstelt de betrouwbaarheid van de rapportage.", analysis_date: "2026-12-06", status: "open", ice_impact: 6 },
    { hypothesis: "Onderzoek naar de reconciliatie tussen account- en campagneniveau herstelt betrouwbaarheid van de rapportage volledig.", analysis_date: "2026-08-18", status: "vervangen", ice_impact: 10 },
  ]);
  check("sortering op de ICE van de getoonde rij", ernstGetoond.indexOf("Gids Downloads") < ernstGetoond.indexOf("Onderzoek naar de reconciliatie"), ernstGetoond);
  check("en de herformulering draagt zijn sinds", ernstGetoond.includes("[sinds 2026-08-18, 2 runs, laatst 2026-12-06] Onderzoek naar de reconciliatie"), ernstGetoond);
  // runs telt datums, geen rijen.
  const zelfdeDagVaker = buildOpenPointsBlock([
    { hypothesis: "Verlaag het dagbudget van GreenTech Blog Traffic naar 150 euro.", analysis_date: "2026-12-06", status: "open" },
    { hypothesis: "Verlaag het dagbudget van GreenTech Blog Traffic naar 150 euro.", analysis_date: "2026-12-06", status: "vervangen" },
    { hypothesis: "Verlaag het dagbudget van GreenTech Blog Traffic naar 150 euro.", analysis_date: "2026-11-29", status: "vervangen" },
  ]);
  check("runs telt verschillende datums", zelfdeDagVaker.includes("[sinds 2026-11-29, 2 runs, laatst 2026-12-06]"), zelfdeDagVaker);
  const kortGetal = buildOpenPointsBlock([{ hypothesis: "Verhoog budget naar 150", status: "open" }, { hypothesis: "Verhoog budget naar 220", status: "open" }]);
  check("korte teksten die alleen in een getal verschillen, blijven apart", kortGetal.includes("150") && kortGetal.includes("220"));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
