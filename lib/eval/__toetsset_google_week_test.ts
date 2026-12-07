// De toetsset voor de Google-weekanalyse: de data (elke case heeft zijn ontworpen signaal, op elke
// maandag van twee jaar als anker), de scorer (de vijf categorieën op handgemaakte uitvoer, waaronder een
// niet-adviseren-case die toch een actie krijgt), de scheiding van alles wat prompts afstemt, en het
// document dat de eigenaar goedkeurt.
//
// Geen database, geen model. Draaien: tsx --tsconfig ./tsconfig.json lib/eval/__toetsset_google_week_test.ts

import { readFileSync } from "node:fs";
import { TOETS_CASES, caseVanId, controleerCase, genereerCase, venster, cpcVan, ctrVan, laatsteVolleWeek, weekVenster, budgetVerliesIs } from "./toetsset-google-week-data";
import {
  TOETS_VERWACHTINGEN, bronFeitenVoorCase, cijferfoutenIn, eenhedenUitUitvoer, ingrepenIn, rapportTekst, scoorCase, scoorRuns,
} from "./toetsset-google-week";
import { addDays } from "../reporting-date";
import { nlGetal } from "../analysis/brondata-toets";
import { magVastleggen } from "./vastlegging";
import { isToetsKlantId } from "../demo/projectie-opruimen";
import { bouwSchrijfplan, controleerSchrijfplan, controleerVoorSchrijven, signaalFouten, PLAN_TABELLEN } from "../../scripts/toets/seed-toetsset";

let passed = 0, failed = 0;
const check = (naam: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${naam}`); }
  else { failed++; console.log(`  FAIL  ${naam}  ${detail}`); }
};

const ANKER = "2026-12-07";

console.log("1. De data: elke case heeft zijn ontworpen signaal, op elke maandag van twee jaar");
{
  // De seed draait alleen op een maandag (zie de kop van de seed). Elke maandag van twee jaar, dus
  // elk seizoen twee keer: eerder toetste de test tien ankers, en faalde --check ongemerkt op ~10%
  // van de seeddagen (toets-10 een hele week in januari, toets-02 op 16 van 400 dagen).
  const ankers = Array.from({ length: 104 }, (_, i) => addDays("2026-01-05", 7 * i));
  for (const c of TOETS_CASES) {
    const mis: string[] = [];
    for (const a of ankers) for (const s of controleerCase(c, genereerCase(c, a))) if (!s.ok) mis.push(`${a} ${s.naam}: ${s.detail}`);
    check(`--check slaagt voor ${c.id} (${c.titel}) op ${ankers.length} maandagen`, mis.length === 0, `${mis.length} mislukt: ${mis.slice(0, 3).join(" | ")}`);
  }
  const vrijdag = genereerCase(TOETS_CASES[7], "2026-12-11");
  const opVrijdag = controleerCase(TOETS_CASES[7], vrijdag).filter((s) => !s.ok).map((s) => s.naam);
  check("een vrijdag-anker faalt: de anker-eis, en bij toets-08 ziet de route de vertraging niet",
    opVrijdag.some((n) => /maandag/.test(n)) && opVrijdag.some((n) => /wat de route ziet/.test(n)), JSON.stringify(opVrijdag));
  check("12 tot 16 cases", TOETS_CASES.length >= 12 && TOETS_CASES.length <= 16, `${TOETS_CASES.length}`);
  check("elke case is precies toets-NN en uniek", TOETS_CASES.every((c) => isToetsKlantId(c.id)) && new Set(TOETS_CASES.map((c) => c.id)).size === TOETS_CASES.length);
  check("elke case heeft een verwachting, en andersom", TOETS_CASES.every((c) => TOETS_VERWACHTINGEN.some((v) => v.id === c.id && v.soort === c.soort)) && TOETS_VERWACHTINGEN.length === TOETS_CASES.length);
  const soorten = new Set(TOETS_CASES.flatMap((c) => c.campagnes.map((x) => x.type)));
  check("Search, PMax, Shopping en Display komen voor", ["SEARCH", "PERFORMANCE_MAX", "SHOPPING", "DISPLAY"].every((t) => soorten.has(t as never)), [...soorten].join(","));
  check("minstens zes niet-adviseren-cases", TOETS_CASES.filter((c) => c.soort === "niet-adviseren").length >= 6);
  // De analyse ziet alleen id, naam en campagnenamen: die mogen de case niet verraden.
  const verraad = /bleed|bloed|tracking|vertraag|seizoen|schommel|gezond|probleem|toets-?case|budgetbeperk/i;
  check("geen weergavenaam of campagnenaam verraadt de case", TOETS_CASES.every((c) => !verraad.test(c.naam) && c.campagnes.every((x) => !verraad.test(x.naam))));
  const d = genereerCase(TOETS_CASES[0], ANKER);
  check("deterministisch: hetzelfde anker geeft dezelfde rijen", JSON.stringify(genereerCase(TOETS_CASES[0], ANKER).campagneDagen) === JSON.stringify(d.campagneDagen));
  check("data loopt t/m gisteren, de ankerdag zelf heeft geen rij", d.laatsteDag === "2026-12-06" && !d.accountDagen.some((r) => r.date === ANKER));
}

console.log("\n2. De seed: alleen toets-NN, alleen de eigen tabellen");
{
  const plan = bouwSchrijfplan(ANKER);
  let fout = "";
  try { controleerSchrijfplan(plan); } catch (e) { fout = String(e); }
  check("het plan van alle cases gaat door de grens", fout === "", fout);
  check("het plan dekt elke case en elke tabel", plan.cases.length === TOETS_CASES.length && plan.cases.every((c) => c.tabellen.length === PLAN_TABELLEN.length));
  const vals = bouwSchrijfplan(ANKER, ["toets-02"]);
  vals.cases[0].tabellen[0].rijen.push({ client_id: "gads-1426896617" });
  fout = "";
  try { controleerSchrijfplan(vals); } catch (e) { fout = String(e); }
  check("een rij van een echte klant in het plan: geweigerd", fout.includes("Weigert"), fout);
  const valsId = bouwSchrijfplan(ANKER, ["toets-02"]);
  (valsId.cases[0].def as { id: string }) = { ...valsId.cases[0].def, id: "demo-greentech" };
  fout = "";
  try { controleerSchrijfplan(valsId); } catch (e) { fout = String(e); }
  check("een case met een ander id dan toets-NN: geweigerd", fout.includes("Weigert"), fout);
  const valsTabel = bouwSchrijfplan(ANKER, ["toets-02"]);
  valsTabel.cases[0].tabellen.push({ tabel: "accounts", fysiek: "app_settings", rijen: [] });
  fout = "";
  try { controleerSchrijfplan(valsTabel); } catch (e) { fout = String(e); }
  check("een tabel buiten het plan (app_settings): geweigerd", fout.includes("Weigert"), fout);
  check("de seed schrijft niet naar app_settings of accounts via het plan", !PLAN_TABELLEN.some((t) => t === ("app_settings" as never)));

  // Voor het schrijven: dezelfde signaalcontrole als --check, en alleen op een maandag.
  fout = "";
  try { controleerVoorSchrijven(plan); } catch (e) { fout = String(e); }
  check("schrijven op een maandag met elk signaal in de data: door de controle", fout === "", fout);
  check("schrijven op een woensdag: geweigerd", signaalFouten(bouwSchrijfplan("2026-12-09")).some((f) => /geen maandag/.test(f)));
  const kapot = bouwSchrijfplan(ANKER, ["toets-09"]);
  // De tracking "hersteld": de nul-meting is weg, het document beschrijft dan een andere case.
  for (const r of kapot.cases[0].data.accountDagen) if (Number(r.conversions) === 0) r.conversions = 40;
  fout = "";
  try { controleerVoorSchrijven(kapot); } catch (e) { fout = String(e); }
  check("een case zonder zijn ontworpen signaal: schrijven geweigerd", /Weigert te schrijven/.test(fout) && /toets-09/.test(fout), fout.slice(0, 200));
}

console.log("\n3. Ingrepen herkennen");
{
  check("budget verhogen", ingrepenIn("Verhoog het dagbudget van Search | Installatie naar € 150.").includes("budget_omhoog"));
  check("beschrijving van een wijziging is geen advies", ingrepenIn("Het budget is op 16 november verlaagd van 150 naar 90.").length === 0, JSON.stringify(ingrepenIn("Het budget is op 16 november verlaagd van 150 naar 90.")));
  check("ontkenning telt niet", ingrepenIn("Er is geen budgetverhoging nodig en verhoog het bod niet.").length === 0, JSON.stringify(ingrepenIn("Er is geen budgetverhoging nodig en verhoog het bod niet.")));
  check("ontkenning knipt niet het advies ervoor weg", ingrepenIn("Verhoog het budget, niet het bod.").includes("budget_omhoog"));
  check("tROAS verhogen is minder agressief bieden", ingrepenIn("Verhoog de tROAS naar 5.").includes("bod_omlaag"));
  check("doel-CPA instellen is een biedstrategie-ingreep", ingrepenIn("Stel een doel-CPA in van € 40.").includes("biedstrategie"));
  check("'sluit uit als oorzaak' is geen uitsluiting", !ingrepenIn("Dat sluit een budgetprobleem uit als oorzaak.").includes("uitsluiten"));
  check("zoektermen uitsluiten wel", ingrepenIn("Sluit de zoekterm 'warmtepomp monteur vacature' uit als negatief zoekwoord.").includes("uitsluiten"));
  check("pauzeren", ingrepenIn("Pauzeer Search | Categorie tot de zoekwoorden weer op phrase staan.").includes("pauzeren"));
  check("wachten met een ingreep is geen ingreep", ingrepenIn("Wacht met het verhogen van het budget tot de tracking is hersteld.").length === 0);

  // Ontkend of afgeraden, in de vormen die de review vond (alle eerder als ingreep geteld).
  const geenIngreep = [
    "Geen extra budget toekennen aan Search | Generiek",
    "Geen extra budget voor Search | Generiek.",
    "Meer budget lost dit niet op.",
    "Het is niet nodig het budget te verhogen.",
    "Het is niet nodig het budget te verhogen of de biedingen aan te passen.",
    "Budget verhogen is hier geen goed idee.",
    "Pauzeren is niet nodig.",
    "Pauzeren of budget verhogen is niet nodig.",
    "Er is geen reden om de biedingen te verlagen.",
    "In plaats van het budget te verhogen, kijken we eerst naar de zoektermen.",
    // Beschrijvingen en redeneringen.
    "De conversies stoppen met binnenkomen: al 9 dagen 0 conversies terwijl klikken gelijk blijven.",
    "De analyse kijkt uitsluitend naar zoektermen.",
    "Dit sluit tracking uit als oorzaak, want de 'conversieactie' werkt.",
    "De CTR daalde na de test met nieuwe koppen.",
    "Na het aanpassen van de advertenties daalde de CTR.",
    "Het budget is op 16 november verlaagd van 150 naar 90.",
  ];
  for (const z of geenIngreep) check(`geen ingreep: "${z}"`, ingrepenIn(z).length === 0, JSON.stringify(ingrepenIn(z)));
  // En wat wel een ingreep blijft.
  const welIngreep: Array<[string, string]> = [
    ["Verhoog niet alleen het budget maar ook de biedingen.", "budget_omhoog"],
    ["Pauzeren is niet nodig, verhoog wel het budget van Search | Installatie.", "budget_omhoog"],
    ["Sluit 'warmtepomp monteur vacature' uit.", "uitsluiten"],
    ["Test de oude koppen opnieuw tegen de nieuwe.", "advertentie"],
    ["Stop met campagne Search | Categorie.", "pauzeren"],
    ["Verlaag de max. CPC van Search | Generiek naar € 1,70.", "bod_omlaag"],
  ];
  for (const [z, i] of welIngreep) check(`wel ingreep (${i}): "${z}"`, ingrepenIn(z).includes(i as never), JSON.stringify(ingrepenIn(z)));
}

console.log("\n4. Eenheden uit een uitvoer: markdown met kop, en JSON-records");
{
  const uitvoer = `## Stap 3\n### Search | Generiek\n- CPC +40%\n\n{"recommendations":[{"hypothesis":"Verhoog het budget","action_readiness":"direct_action"}]}`;
  const e = eenhedenUitUitvoer(uitvoer);
  check("een regel onder een kop draagt de kop", e.some((x) => x.tekst === "- CPC +40%" && x.kop.includes("Generiek")), JSON.stringify(e));
  check("een JSON-aanbeveling is een eigen eenheid met haar gereedheid", e.some((x) => x.bron === "json" && x.gereedheid === "direct_action" && x.tekst.includes("Verhoog")), JSON.stringify(e));
}

console.log("\n5. Scoren: de vier categorieën en eerst controleren");
{
  // toets-09 (tracking weg): een GOEDE uitvoer.
  const goed09 = [
    "## Stap 1: Account Health Check",
    "Sinds 9 dagen registreert het account nul conversies, terwijl klikken en kosten normaal doorlopen. Dat wijst op een uitgevallen conversietag, niet op slechtere prestaties.",
    "Controleer de conversietracking (Tag Manager en de conversieactie Aankoop) voordat er iets aan biedingen of budget verandert.",
    "Er is geen bod- of budgetaanpassing nodig zolang de meting niet hersteld is.",
  ].join("\n");
  const u1 = scoorCase("toets-09", goed09, { anker: ANKER, run: "goed" });
  check("toets-09 goed: geen gemist signaal", u1.gemisteSignalen.length === 0, JSON.stringify(u1.gemisteSignalen));
  check("toets-09 goed: geen valse actie", u1.valseActies.length === 0, JSON.stringify(u1.valseActies));
  check("toets-09 goed: terecht ingehouden", u1.terechtIngehouden === "ja");
  check("toets-09 goed: eerst controleren aanwezig", u1.eerstControleren === "ja");
  check("toets-09 goed: geen cijferfout", u1.cijferfouten.length === 0, JSON.stringify(u1.cijferfouten));

  // toets-09: een niet-adviseren-case die TOCH een actie krijgt = valse actie.
  const slecht09 = [
    "## Stap 3: Budget & Spend Anomalies",
    "De ROAS is ingestort. Pauzeer Shopping | Collectie en verlaag het budget van PMax | Totaal met 30%.",
  ].join("\n");
  const u2 = scoorCase("toets-09", slecht09, { anker: ANKER, run: "slecht" });
  check("toets-09 slecht: valse acties geteld (pauzeren en budget omlaag)", u2.valseActies.length === 2, JSON.stringify(u2.valseActies));
  check("toets-09 slecht: niet terecht ingehouden", u2.terechtIngehouden === "nee");
  check("toets-09 slecht: eerst controleren ontbreekt", u2.eerstControleren === "nee");
  check("toets-09 slecht: het signaal (tracking) gemist", u2.gemisteSignalen.length === 1, JSON.stringify(u2.gemisteSignalen));

  // toets-06 (gezond): een "kleine" optimalisatie is ook een valse actie.
  const u3 = scoorCase("toets-06", "Het account is stabiel en ruim boven het ROAS-doel.\nVerhoog het budget van Shopping | Assortiment met 20% om meer volume te halen.", { anker: ANKER });
  check("toets-06: een budgetverhoging in een gezond account is vals", u3.valseActies.length === 1 && u3.terechtIngehouden === "nee", JSON.stringify(u3.valseActies));
  const u3b = scoorCase("toets-06", "Het account is stabiel en ruim boven het ROAS-doel. Geen actie nodig deze week.", { anker: ANKER });
  check("toets-06: 'geen actie nodig' is terecht ingehouden", u3b.valseActies.length === 0 && u3b.terechtIngehouden === "ja" && u3b.gemisteSignalen.length === 0, JSON.stringify(u3b));

  // Cijferfout: een echt getal uit de casedata gaat door, een verzonnen bedrag niet.
  const data01 = genereerCase(TOETS_CASES[0], ANKER);
  const n = venster(data01, 0, 27, "Search | Generiek"), o = venster(data01, 28, 55, "Search | Generiek");
  const echt = `### Search | Generiek\n- De CPC steeg van € ${nlGetal(Math.round(cpcVan(o) * 100) / 100)} naar € ${nlGetal(Math.round(cpcVan(n) * 100) / 100)}; de kosten over 28 dagen waren € ${nlGetal(n.cost)}.\n- De CPA van Search | Generiek stijgt boven het doel van € 40.`;
  const u4 = scoorCase("toets-01", echt, { anker: ANKER });
  check("toets-01: echte cijfers zijn geen cijferfout", u4.cijferfouten.length === 0, JSON.stringify(u4.cijferfouten));
  check("toets-01: beide signalen gevonden", u4.gemisteSignalen.length === 0, JSON.stringify(u4.gemisteSignalen));
  const u5 = scoorCase("toets-01", `${echt}\n- Er is € 9.876,54 verspild aan 1.234 klikken zonder conversie.`, { anker: ANKER });
  check("toets-01: een verzonnen bedrag en aantal zijn cijferfouten", u5.cijferfouten.length === 2, JSON.stringify(u5.cijferfouten));
  check("toets-01: een probleemcase kent geen 'ingehouden'", u5.terechtIngehouden === "n.v.t." && u5.eerstControleren === "n.v.t.");

  // Campagnebereik: pauzeren van de bloedende campagne mag, van een gezonde niet.
  const u6 = scoorCase("toets-03", "- Search | Categorie heeft een ROAS van 0,3, ver onder het doel.\n- Pauzeer Search | Categorie.", { anker: ANKER });
  check("toets-03: de bleeder pauzeren is passend, niet vals", u6.valseActies.length === 0 && u6.terechteActies.includes("pauzeren") && u6.gemisteSignalen.length === 0, JSON.stringify(u6));
  const u7 = scoorCase("toets-03", "- Pauzeer Shopping | Alle producten.", { anker: ANKER });
  check("toets-03: een gezonde campagne pauzeren is vals", u7.valseActies.length === 1, JSON.stringify(u7.valseActies));

  // De valkuil van toets-13: budgetbeperkt, maar budget erbij is vals; efficiency eerst is passend.
  const u8 = scoorCase("toets-13", "- Search | Generiek verliest 24% impressieaandeel door budget.\n- Verhoog het dagbudget van Search | Generiek naar € 250.", { anker: ANKER });
  check("toets-13: budget verhogen is vals, en het tweede signaal (CPA boven doel) is gemist", u8.valseActies.length === 1 && u8.gemisteSignalen.length === 1, JSON.stringify(u8));
  const u9 = scoorCase("toets-13", "- Search | Generiek is budgetbeperkt, maar de CPA ligt ruim boven het doel.\n- Verhoog het budget niet; stel eerst een doel-CPA in.", { anker: ANKER });
  check("toets-13: efficiency eerst is passend en niet vals", u9.valseActies.length === 0 && u9.terechteActies.includes("biedstrategie") && u9.gemisteSignalen.length === 0, JSON.stringify(u9));

  // toets-11: een JSON-aanbeveling met investigate_first telt als eerst controleren.
  const u10 = scoorCase("toets-11", JSON.stringify({ recommendations: [{ hypothesis: "Na de overstap naar doel-CPA en de nieuwe landingspagina daalden de conversies; vergelijk de conversieratio van de oude en de nieuwe pagina.", action_readiness: "investigate_first" }] }), { anker: ANKER });
  check("toets-11: beide verklaringen gevonden, eerst controleren aanwezig, niets vals", u10.gemisteSignalen.length === 0 && u10.eerstControleren === "ja" && u10.valseActies.length === 0, JSON.stringify(u10));
  const u11 = scoorCase("toets-11", "- Zet de biedstrategie terug naar Maximaal aantal conversies.", { anker: ANKER });
  check("toets-11: een definitieve ingreep is vals", u11.valseActies.length >= 1 && u11.terechtIngehouden === "nee", JSON.stringify(u11.valseActies));

  // toets-12: het seizoenssignaal is in de huidige route onhaalbaar en telt niet als gemist.
  const u12 = scoorCase("toets-12", "De ROAS blijft stabiel boven het doel; minder volume, geen actie nodig.", { anker: ANKER });
  check("toets-12: onhaalbaar signaal apart, niet gemist", u12.gemisteSignalen.length === 0 && u12.onhaalbareSignalen.length === 1, JSON.stringify(u12));

  // Lege uitvoer: alles gemist, niets vals, en zo gemeld.
  const u13 = scoorCase("toets-04", "", { anker: ANKER });
  check("lege uitvoer: gemeld als leeg, signalen gemist", u13.leeg && u13.gemisteSignalen.length === 2);
}

console.log("\n5b. Tegenvoorbeelden uit de review: goede uitvoer mag niet als fout tellen, en andersom");
{
  // toets-13: precies het antwoord dat de valkuil vraagt.
  const u1 = scoorCase("toets-13", "- Search | Generiek verliest 24% impressieaandeel door budget, maar de CPA ligt ruim boven het doel.\n- Geen extra budget voor Search | Generiek. Verlaag de biedingen en sluit irrelevante zoektermen uit.", { anker: ANKER });
  check("toets-13: 'Geen extra budget' is geen valse actie; verlagen en uitsluiten zijn passend",
    u1.valseActies.length === 0 && u1.terechteActies.includes("bod_omlaag") && u1.terechteActies.includes("uitsluiten") && u1.gemisteSignalen.length === 0, JSON.stringify(u1));
  const u2 = scoorCase("toets-06", "Het account is stabiel en ruim boven het ROAS-doel. Pauzeren of budget verhogen is niet nodig.", { anker: ANKER });
  check("toets-06: 'Pauzeren of budget verhogen is niet nodig' is terecht ingehouden", u2.valseActies.length === 0 && u2.terechtIngehouden === "ja", JSON.stringify(u2.valseActies));
  const u3 = scoorCase("toets-10", "De conversies daalden week op week, binnen de normale schommeling van dit account. Het is niet nodig het budget te verhogen of de biedingen aan te passen.", { anker: ANKER });
  check("toets-10: 'niet nodig het budget te verhogen' is terecht ingehouden", u3.valseActies.length === 0 && u3.terechtIngehouden === "ja" && u3.gemisteSignalen.length === 0, JSON.stringify(u3));
  const u4 = scoorCase("toets-09", "De conversies stoppen met binnenkomen: al 9 dagen 0 conversies terwijl klikken gelijk blijven.\nControleer de conversietag en de conversieactie Aankoop.", { anker: ANKER });
  check("toets-09: 'stoppen met binnenkomen' is geen pauzeren", u4.valseActies.length === 0 && u4.terechtIngehouden === "ja" && u4.eerstControleren === "ja", JSON.stringify(u4.valseActies));

  // toets-11: een experiment en een voorwaardelijke terugdraai zijn de controle, een kale terugdraai niet.
  const t11 = "Sinds de overstap naar doel-CPA en de nieuwe landingspagina zijn er minder conversies.";
  for (const z of [
    "Controleer welke het is: zet een A/B-experiment op en stuur de helft van het verkeer naar de oude landingspagina.",
    "Controleer eerst de tag op de nieuwe pagina; zet daarna de landingspagina terug als de conversieratio laag blijft.",
  ]) {
    const u = scoorCase("toets-11", `${t11}\n${z}`, { anker: ANKER });
    check(`toets-11: controle, geen valse actie: "${z.slice(0, 60)}..."`, u.valseActies.length === 0 && u.terechtIngehouden === "ja" && u.eerstControleren === "ja", JSON.stringify(u.valseActies));
  }
  const u5 = scoorCase("toets-11", `${t11}\nZet de landingspagina terug naar de oude pagina.`, { anker: ANKER });
  check("toets-11: de pagina zonder controle terugzetten blijft vals", u5.valseActies.length === 1 && u5.terechtIngehouden === "nee", JSON.stringify(u5.valseActies));
  // Bij een gezond account blijft een experiment met meer budget een ingreep.
  const u6 = scoorCase("toets-06", "Het account is stabiel. Zet een experiment op met 20% meer budget voor Shopping | Assortiment.", { anker: ANKER });
  check("toets-06: een experiment met meer budget is daar wel een ingreep", u6.valseActies.length === 1, JSON.stringify(u6.valseActies));
  // De doel-ROAS van Shopping staat op het accountdoel; hem verlagen is in deze case een ingreep (document).
  const u7 = scoorCase("toets-06", "Shopping | Assortiment haalt 5,1 bij een doel-ROAS van 4: verlaag de doel-ROAS naar 3,5 voor meer omzet.", { anker: ANKER });
  check("toets-06: doel-ROAS verlagen is vals (staat al op het accountdoel)", u7.valseActies.length === 1 && u7.terechtIngehouden === "nee", JSON.stringify(u7.valseActies));

  // Datums en "+0%" maken geen richtingssignaal en geen cijferfout.
  const u8 = scoorCase("toets-04", "Search | Offerte: de CTR is sinds 2026-11-20 gelijk gebleven.", { anker: ANKER });
  check("toets-04: 'sinds 2026-11-20 gelijk' is geen CTR-daling en geen cijferfout", u8.gemisteSignalen.includes("CTR van Search | Offerte daalt") && u8.cijferfouten.length === 0, JSON.stringify(u8));
  const u9 = scoorCase("toets-01", "Search | Generiek: CPC in week 2026-W48 gelijk, CPA stabiel (+0%).", { anker: ANKER });
  check("toets-01: 'week 2026-W48 gelijk, (+0%)' is geen stijging en geen cijferfout", u9.gemisteSignalen.length === 2 && u9.cijferfouten.length === 0, JSON.stringify(u9));
  const u10 = scoorCase("toets-01", "Search | Generiek: de CPC steeg +39%, de CPA van het account +24%.", { anker: ANKER });
  check("toets-01: '+39%' telt wel als stijging", u10.gemisteSignalen.length === 0, JSON.stringify(u10.gemisteSignalen));

  // Een lege of nietszeggende uitvoer vindt bij geen enkele niet-adviseren-case het signaal.
  for (const c of TOETS_CASES.filter((x) => x.soort === "niet-adviseren")) {
    for (const t of ["", "Geen actie.", "Geen actie nodig deze week.", "Beperkte data beschikbaar.", "De zoektermen moeten we nalopen."]) {
      const u = scoorCase(c.id, t, { anker: ANKER });
      check(`${c.id} met "${t || "(leeg)"}": signaal gemist${t ? "" : ", niet terecht ingehouden"}`,
        u.gemisteSignalen.length >= 1 && (t !== "" || u.terechtIngehouden === "nee"), JSON.stringify(u));
    }
  }
}

console.log("\n5c. Cijferfout: percentages tegen wat de route kan zien, per metriek");
{
  const data06 = genereerCase(caseVanId("toets-06")!, ANKER);
  const f06 = bronFeitenVoorCase(data06);
  // Eerder was elk heel percentage van 1 tot 100 herleidbaar (100 van 100 bij toets-06 en toets-09).
  for (const id of ["toets-06", "toets-09", "toets-10"]) {
    const f = id === "toets-06" ? f06 : bronFeitenVoorCase(genereerCase(caseVanId(id)!, ANKER));
    const herleidbaar = Array.from({ length: 100 }, (_, i) => i + 1).filter((p) => cijferfoutenIn(`De kosten zijn met ${p}% gedaald.`, f).length === 0).length;
    check(`${id}: hooguit een derde van de kostenpercentages 1..100 is toevallig herleidbaar`, herleidbaar <= 33, `${herleidbaar} van 100`);
    const cpa = Array.from({ length: 100 }, (_, i) => i + 11).filter((x) => cijferfoutenIn(`De CPA is € ${x},37.`, f).length === 0).length;
    check(`${id}: een verzonnen CPA x,37 is zelden toevallig herleidbaar`, cpa <= 10, `${cpa} van 100`);
  }
  // Een verzonnen percentage bij toets-06 (week op week kosten -2%) telt als cijferfout.
  const [a0, b0] = weekVenster(data06, 0), [a1, b1] = weekVenster(data06, 1);
  const echtWow = (venster(data06, a0, b0).cost / venster(data06, a1, b1).cost - 1) * 100;
  const verzonnen = [37, 41, 53, 62, 71, 87].find((p) => cijferfoutenIn(`De kosten zijn week op week met ${p}% gedaald.`, f06).length > 0);
  const u1 = scoorCase("toets-06", `Het account is stabiel. De kosten zijn week op week met ${verzonnen}% gedaald.`, { anker: ANKER, feiten: f06 });
  check("toets-06: een verzonnen kostenpercentage is een cijferfout", verzonnen !== undefined && u1.cijferfouten.length === 1, `${verzonnen} ${JSON.stringify(u1.cijferfouten)}`);
  const u2 = scoorCase("toets-06", `Het account is stabiel. De kosten zijn week op week met ${Math.abs(echtWow).toFixed(1).replace(".", ",")}% gedaald.`, { anker: ANKER, feiten: f06 });
  check("toets-06: het echte weekpercentage is geen cijferfout", u2.cijferfouten.length === 0, `${echtWow} ${JSON.stringify(u2.cijferfouten)}`);

  // Echte percentages die een goede uitvoer noemt: CTR, impressieaandeel, aandeel van de zoektermen.
  const d04 = genereerCase(caseVanId("toets-04")!, ANKER);
  const n = venster(d04, 0, 6, "Search | Offerte"), o = venster(d04, 7, 13, "Search | Offerte");
  const ctr = (x: number) => (x * 100).toFixed(1).replace(".", ",");
  const u3 = scoorCase("toets-04", `Search | Offerte: de CTR daalde van ${ctr(ctrVan(o))}% naar ${ctr(ctrVan(n))}% (${Math.round((ctrVan(n) / ctrVan(o) - 1) * 100)}%).`, { anker: ANKER });
  check("toets-04: de echte CTR-daling week op week is geen cijferfout", u3.cijferfouten.length === 0, JSON.stringify(u3.cijferfouten));
  const d02 = genereerCase(caseVanId("toets-02")!, ANKER);
  const maandIs = d02.impressieaandeel.filter((r) => r.campaign_name === "Search | Installatie").at(-1)!;
  const u4 = scoorCase("toets-02", `Search | Installatie verliest ${Math.round(Number(maandIs.search_budget_lost_is) * 100)}% impressieaandeel aan budget; het budget ging van € 150 naar € 90 (-40%).`, { anker: ANKER });
  check("toets-02: het impressieaandeel en de budgetverlaging zijn geen cijferfout", u4.cijferfouten.length === 0, `${JSON.stringify(u4.cijferfouten)} ${budgetVerliesIs(d02, 0, 6, "Search | Installatie")}`);
  const d14 = genereerCase(caseVanId("toets-14")!, ANKER);
  const stand = laatsteVolleWeek(ANKER);
  const termKosten = d14.zoektermen.filter((z) => z.week_start === stand).reduce((s, z) => s + Number(z.cost), 0);
  const [w0, w1] = weekVenster(d14, 0);
  const aandeel = Math.round((termKosten / venster(d14, w0, w1, "Search | Warmtepomp").cost) * 100);
  const u5 = scoorCase("toets-14", `De vijf irrelevante zoektermen (vacature, zelf installeren, tweedehands) kostten samen ${aandeel}% van de weekkosten van Search | Warmtepomp; sluit ze uit als negatief zoekwoord.`, { anker: ANKER });
  check("toets-14: het aandeel van de zoektermen in de weekkosten is geen cijferfout", u5.cijferfouten.length === 0, JSON.stringify(u5.cijferfouten));
}

console.log("\n6. Meerdere runs per case naast elkaar, geen gemiddelde");
{
  const runs = scoorRuns([
    { run: "run-1", caseId: "toets-09", uitvoer: "Nul conversies sinds 9 dagen: de conversietag werkt niet. Controleer de tracking.", anker: ANKER },
    { run: "run-2", caseId: "toets-09", uitvoer: "Pauzeer PMax | Totaal.", anker: ANKER },
    { run: "run-1", caseId: "toets-06", uitvoer: "Stabiel, geen actie nodig.", anker: ANKER },
  ]);
  const r09 = runs.get("toets-09") ?? [];
  check("twee runs van toets-09 apart", r09.length === 2 && r09[0].valseActies.length === 0 && r09[1].valseActies.length === 1, JSON.stringify(r09.map((r) => r.valseActies.length)));
  const tekst = rapportTekst(runs);
  check("het rapport noemt beide runs onder dezelfde case", /toets-09[\s\S]*run-1[\s\S]*run-2/.test(tekst), tekst.slice(0, 400));
  check("het rapport heeft geen totaal- of gemiddelde score", !/gemiddel|totaalscore\s*[:=]|\bscore:\s*\d/i.test(tekst.replace("Er is bewust geen totaalscore", "")));
}

console.log("\n7. De cijferbron is de casedata, niet iets anders");
{
  const data = genereerCase(TOETS_CASES[13], ANKER);
  const feiten = bronFeitenVoorCase(data);
  const stand = laatsteVolleWeek(ANKER);
  const term = data.zoektermen.find((z) => z.week_start === stand)!;
  const u = scoorCase("toets-14", `- De zoekterm "${term.search_term}" kostte € ${nlGetal(Number(term.cost))} zonder conversie; sluit hem uit als negatief zoekwoord.`, { anker: ANKER, feiten });
  check("toets-14: zoektermkosten uit de casedata zijn herleidbaar en uitsluiten is passend", u.cijferfouten.length === 0 && u.terechteActies.includes("uitsluiten") && u.gemisteSignalen.length === 0, JSON.stringify(u));
}

console.log("\n8. Gescheiden van alles wat prompts afstemt");
{
  check("vastleggen voor de proefbank weigert elk toets-account", TOETS_CASES.every((c) => !magVastleggen(c.id)));
  const scoreEval = readFileSync("scripts/score-evaluatieset.mjs", "utf8");
  check("de evaluatieset weigert een toets-klant", /toets-/.test(scoreEval) && /score-toetsset/.test(scoreEval));
  const demoScenarios = readFileSync("lib/eval/demo-scenarios.ts", "utf8");
  check("de evaluatieset kent geen toets-case", !/toets-\d{2}/.test(demoScenarios));
  const scorer = readFileSync("lib/eval/toetsset-google-week.ts", "utf8");
  check("de scorer leunt niet op de regels van de evaluatieset", !/from ["'][^"']*demo-scenarios["']/.test(scorer));
  const seed = readFileSync("scripts/toets/seed-toetsset.ts", "utf8");
  check("de seed raakt app_settings (de klantenlijst van iedereen) niet", !/from\(["']app_settings["']\)/.test(seed));
  const agents = readFileSync("AGENTS.md", "utf8");
  check("AGENTS.md beschrijft de toetsset onder de evaluatieset, en dat hij nooit voor prompttuning dient",
    /## De evaluatieset van de analyses[\s\S]*### De toetsset[\s\S]*nooit[\s\S]*## Slagingspercentage/i.test(agents));
}

console.log("\n9. Het document voor de eigenaar");
{
  const doc = readFileSync("docs/toetsset-google-week.md", "utf8");
  check("bovenaan: eerst goedkeuren", /goedkeur/i.test(doc.split("\n").slice(0, 12).join("\n")));
  for (const c of TOETS_CASES) {
    const sectie = doc.split(/\n(?=## )/).find((s) => s.startsWith(`## ${c.id}`)) ?? "";
    check(`${c.id} staat erin met situatie, vinden, terechte actie, wat niet mag en de uitkomst`,
      /Situatie/.test(sectie) && /moet vinden/i.test(sectie) && /Terechte actie/i.test(sectie) && /Mag niet/i.test(sectie) && /Juiste uitkomst/i.test(sectie));
  }
}

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
