// De toetsset voor de Google-weekanalyse: de data (elke case heeft zijn ontworpen signaal, op elke
// weekdag als anker), de scorer (de vijf categorieën op handgemaakte uitvoer, waaronder een
// niet-adviseren-case die toch een actie krijgt), de scheiding van alles wat prompts afstemt, en het
// document dat de eigenaar goedkeurt.
//
// Geen database, geen model. Draaien: tsx --tsconfig ./tsconfig.json lib/eval/__toetsset_google_week_test.ts

import { readFileSync } from "node:fs";
import { TOETS_CASES, controleerCase, genereerCase, venster, cpcVan, laatsteVolleWeek } from "./toetsset-google-week-data";
import {
  TOETS_VERWACHTINGEN, bronFeitenVoorCase, eenhedenUitUitvoer, ingrepenIn, rapportTekst, scoorCase, scoorRuns,
} from "./toetsset-google-week";
import { nlGetal } from "../analysis/brondata-toets";
import { magVastleggen } from "./vastlegging";
import { isToetsKlantId } from "../demo/projectie-opruimen";
import { bouwSchrijfplan, controleerSchrijfplan, PLAN_TABELLEN } from "../../scripts/toets/seed-toetsset";

let passed = 0, failed = 0;
const check = (naam: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${naam}`); }
  else { failed++; console.log(`  FAIL  ${naam}  ${detail}`); }
};

const ANKER = "2026-12-07";

console.log("1. De data: elke case heeft zijn ontworpen signaal, op elk anker van een week");
{
  // Zeven opeenvolgende ankers (elke weekdag) plus drie in andere seizoenen: de signalen mogen niet
  // afhangen van op welke dag de seed draait.
  const ankers = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-07", "2026-03-01", "2026-06-15", "2027-01-01"];
  for (const c of TOETS_CASES) {
    const mis: string[] = [];
    for (const a of ankers) for (const s of controleerCase(c, genereerCase(c, a))) if (!s.ok) mis.push(`${a} ${s.naam}: ${s.detail}`);
    check(`--check slaagt voor ${c.id} (${c.titel}) op ${ankers.length} ankers`, mis.length === 0, mis.slice(0, 3).join(" | "));
  }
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
