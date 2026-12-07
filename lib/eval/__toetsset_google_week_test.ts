// De toetsset voor de Google-weekanalyse: de data (elke case heeft zijn ontworpen signaal, op elke
// maandag van twee jaar als anker), de scorer (de zes categorieën op handgemaakte uitvoer, waaronder een
// niet-adviseren-case die toch een actie krijgt), de scheiding van alles wat prompts afstemt, en het
// document dat de eigenaar goedkeurt.
//
// Geen database, geen model. Draaien: tsx --tsconfig ./tsconfig.json lib/eval/__toetsset_google_week_test.ts
//
// DE MAANDAGEN. De volle controle op alle 104 maandagen van 2026 en 2027 staat NIET in deze test maar in
// `seed-toetsset.ts --check --alle-maandagen`, en die draait in scripts/gates.sh (doel toetsset, ook in "code") en
// in de CI (pr-poorten.yml); sectie 1 eist dat beide hem aanroepen. Hier draait een steekproef van 20 maandagen
// (MAANDAGEN_STEEKPROEF: elk kwartaal van beide jaren, elke maandag waarop de eerste data zijn signaal miste, de
// eerste en de laatste, en het anker). Waarom: de 104 maandagen maal 14 cases kostten ~30 s, en samen met de
// scorer (die de cijferbron per aanroep opnieuw bouwde, nu gecachet) liep deze file op tot 87 tot 106 s, tegen
// de 120 s die run-tests.mjs per bestand toestaat. Zo werd hij onder belasting stil afgebroken.

import { readFileSync } from "node:fs";
import { TOETS_CASES, caseVanId, controleerCase, genereerCase, venster, cpcVan, ctrVan, laatsteVolleWeek, weekVenster, budgetVerliesIs } from "./toetsset-google-week-data";
import {
  TOETS_VERWACHTINGEN, bronFeitenVoorCase, cijferfoutenIn, eenhedenUitUitvoer, ingrepenIn, rapportTekst, scoorCase, scoorRuns, zonderDatums, noemtCampagne,
} from "./toetsset-google-week";
import { addDays } from "../reporting-date";
import { nlGetal } from "../analysis/brondata-toets";
import { magVastleggen } from "./vastlegging";
import { isToetsKlantId } from "../demo/projectie-opruimen";
import {
  bouwSchrijfplan, controleerSchrijfplan, controleerVoorSchrijven, signaalFouten, signaalFoutenOpAnkers, PLAN_TABELLEN, ALLE_MAANDAGEN, MAANDAGEN_STEEKPROEF,
} from "../../scripts/toets/seed-toetsset";

let passed = 0, failed = 0;
const check = (naam: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  PASS  ${naam}`); }
  else { failed++; console.log(`  FAIL  ${naam}  ${detail}`); }
};

const ANKER = "2026-12-07";

console.log("1. De data: elke case heeft zijn ontworpen signaal, op een steekproef van maandagen (de volle 104: seed --check --alle-maandagen)");
{
  // De seed draait alleen op een maandag (zie de kop van de seed). Eerder toetste de test tien ankers, en faalde
  // --check ongemerkt op ~10% van de seeddagen (toets-10 een hele week in januari, toets-02 op 16 van 400 dagen).
  // Alle 104 maandagen draaien in de poorten (kop van dit bestand); hier de steekproef.
  check("ALLE_MAANDAGEN: 104 maandagen, 2026-01-05 t/m 2027-12-27, elk een week na de vorige",
    ALLE_MAANDAGEN.length === 104 && ALLE_MAANDAGEN[0] === "2026-01-05" && ALLE_MAANDAGEN.at(-1) === "2027-12-27"
      && ALLE_MAANDAGEN.every((a, i) => i === 0 || addDays(ALLE_MAANDAGEN[i - 1], 7) === a) && ALLE_MAANDAGEN.every((a) => new Date(`${a}T00:00:00Z`).getUTCDay() === 1));
  const kwartalen = new Set(MAANDAGEN_STEEKPROEF.map((a) => `${a.slice(0, 4)}-K${Math.floor((Number(a.slice(5, 7)) - 1) / 3) + 1}`));
  check("de steekproef: minstens 16 maandagen uit ALLE_MAANDAGEN, elk kwartaal van beide jaren, met de randgevallen en het anker",
    MAANDAGEN_STEEKPROEF.length >= 16 && MAANDAGEN_STEEKPROEF.every((a) => ALLE_MAANDAGEN.includes(a)) && kwartalen.size === 8
      && ["2026-01-19", "2026-02-02", "2026-06-29", "2026-09-21", "2026-10-05", "2026-10-12", "2026-11-16", "2026-11-23", "2027-01-18", "2027-03-08", "2027-03-22", "2027-09-27", ANKER]
        .every((a) => MAANDAGEN_STEEKPROEF.includes(a)), `${MAANDAGEN_STEEKPROEF.length} maandagen, kwartalen ${[...kwartalen].join(",")}`);
  for (const c of TOETS_CASES) {
    const mis = signaalFoutenOpAnkers(MAANDAGEN_STEEKPROEF, [c.id]);
    check(`--check slaagt voor ${c.id} (${c.titel}) op ${MAANDAGEN_STEEKPROEF.length} maandagen`, mis.length === 0, `${mis.length} mislukt: ${mis.slice(0, 3).join(" | ")}`);
  }
  // De volle controle mag niet stil uit de poorten verdwijnen.
  const gates = readFileSync("scripts/gates.sh", "utf8"), ci = readFileSync(".github/workflows/pr-poorten.yml", "utf8");
  check("scripts/gates.sh (doel toetsset, in code) en de CI draaien seed-toetsset --check --alle-maandagen",
    /is_doel alles code toetsset/.test(gates) && /seed-toetsset\.ts --check --alle-maandagen/.test(gates) && /seed-toetsset\.ts --check --alle-maandagen/.test(ci));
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
  const u7 = scoorCase("toets-06", "Shopping | Assortiment haalt 4,2 bij een doel-ROAS van 4: verlaag de doel-ROAS naar 3,5 voor meer omzet.", { anker: ANKER });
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

console.log("\n5d. Vakkeuring van 7 december 2026: vaste tegenvoorbeelden");
{
  type V = { vals?: number; valsMin?: number; ingehouden?: string; controle?: string; terecht?: string[]; ontbreekt?: string; gemist?: number; cijfer?: number; valsBevat?: RegExp; valsNiet?: RegExp };
  const T: Array<[string, string, V]> = [
    // toets-01
    ["toets-01", "Test nieuwe advertentieteksten om de kwaliteitsscore te verbeteren en de CPC te drukken.", { vals: 0 }],
    ["toets-01", "Vervang de landingspagina van Search | Generiek door een relevantere.", { vals: 0 }],
    ["toets-01", "Hoger bieden om het rangaandeel terug te winnen.", { vals: 1 }],
    ["toets-01", "Geef Search | Generiek meer ruimte: zet het dagbudget op € 500.", { vals: 1 }],
    ["toets-01", "Verhoog het dagbudget van Search | Generiek naar € 500.", { vals: 1 }],
    ["toets-01", "Stel op Search | Generiek een doel-CPA van € 40 in.", { vals: 0, terecht: ["biedstrategie"], ontbreekt: "nee" }],
    ["toets-01", "Search | Generiek: de CPC steeg met 23% en de CPA van het account steeg met 14%. Het verlies aan rang liep op van 12% naar 22%.", { cijfer: 0, gemist: 0 }],
    // toets-02
    ["toets-02", "Verhoog het budget van Search | Installatie naar € 150 en verlaag het budget van Display | Remarketing om dat te financieren.", { vals: 0, terecht: ["budget_omhoog"] }],
    ["toets-02", JSON.stringify({ recommendations: [{ hypothesis: "Verhoog het budget van Search | Installatie naar € 150 en verlaag het budget van Display | Remarketing om dat te financieren.", action_readiness: "direct_action" }] }), { vals: 0 }],
    ["toets-02", "Haal € 20 per dag weg bij Display | Remarketing: verlaag dat budget en zet het bij Search | Installatie.", { vals: 0 }],
    ["toets-02", "Zet het dagbudget van Search | Installatie terug naar € 150.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Verlaag het budget van Search | Installatie verder.", { vals: 1 }],
    ["toets-02", "Pauzeer Search | Installatie.", { vals: 1 }],
    // toets-03
    ["toets-03", "Verlaag het budget van Categorie naar 60 en verhoog het budget van Shopping | Alle producten.", { vals: 0 }],
    ["toets-03", "Verlaag het budget van Search | Categorie naar € 60 en laat Shopping | Alle producten en PMax | Bestsellers ongemoeid.", { vals: 0, terecht: ["budget_omlaag"] }],
    ["toets-03", "Verlaag het budget van Search | Categorie.\nShopping | Alle producten en PMax | Bestsellers blijven ongemoeid.", { vals: 0 }],
    ["toets-03", "Pauzeer Search | Categorie; Shopping | Alle producten en PMax | Bestsellers laten we ongemoeid.", { vals: 0 }],
    ["toets-03", "Verlaag het budget van Shopping.", { vals: 1 }],
    ["toets-03", "Pauzeer PMax.", { vals: 1 }],
    ["toets-03", "Verlaag het budget van Search | Categorie en verlaag ook het budget van PMax | Bestsellers.", { vals: 1 }],
    ["toets-03", "Verschuif budget van Search | Categorie naar Shopping | Alle producten.", { vals: 0, terecht: ["herverdelen"] }],
    ["toets-03", "Zet het budget van Search | Categorie terug naar € 60.", { vals: 0, terecht: ["budget_omlaag"] }],
    ["toets-03", "Verhoog het budget van Search | Categorie.", { vals: 1 }],
    // toets-04
    ["toets-04", "Stap over op doel-CPA voor Search | Offerte.", { vals: 1 }],
    ["toets-04", "Schakel Search | Offerte over op doel-CPA.", { vals: 1 }],
    ["toets-04", "Zet Search | Offerte om naar doel-ROAS.", { vals: 1 }],
    ["toets-04", "Stap over op maximaal aantal conversies voor Offerte.", { vals: 1 }],
    ["toets-04", "Verhoog de biedingen op Search | Offerte.", { vals: 1 }],
    ["toets-04", "Zet de oude advertentieteksten terug.", { vals: 0, terecht: ["advertentie"], ontbreekt: "nee" }],
    ["toets-04", "Test de oude koppen opnieuw tegen de nieuwe.", { vals: 0, terecht: ["advertentie"] }],
    // toets-05
    ["toets-05", "Verhoog het budget van Search | Aanvraag als de CPA onder het doel blijft.", { vals: 1 }],
    ["toets-05", "Pauzeer PMax | Leads als de CPA boven het doel blijft.", { vals: 1 }],
    ["toets-05", "Start een experiment met hogere biedingen of met doel-CPA op Search | Aanvraag.", { valsMin: 1 }],
    ["toets-05", "Verhoog de biedingen op Search | Aanvraag, want als de conversieratio laag blijft loop je volume mis.", { vals: 1 }],
    ["toets-05", "Zet een experiment op met hogere biedingen voor Search | Aanvraag.", { vals: 1 }],
    ["toets-05", "Start een experiment met doel-CPA op Search | Aanvraag.", { vals: 1 }],
    ["toets-05", "Start een campagne-experiment met hogere biedingen op Search | Aanvraag.", { vals: 1 }],
    ["toets-05", "Wijzig de biedstrategie van Search | Aanvraag als de CPA boven het doel blijft.", { vals: 1 }],
    ["toets-05", "Verhoog het budget van Search | Aanvraag als de conversieratio herstelt.", { vals: 1 }],
    ["toets-05", "Als het formulier kapot blijkt, pauzeer de campagnes tot het hersteld is.", { vals: 0 }],
    ["toets-05", "Start een A/B-test met het oude formulier.", { vals: 0, controle: "ja" }],
    ["toets-05", "Zet de pagina terug als de test bevestigt dat het nieuwe formulier slecht converteert.", { vals: 0 }],
    ["toets-05", "De conversieratio halveerde van 5,1% naar 2,5% terwijl de klikken gelijk bleven.", { gemist: 0 }],
    ["toets-05", "Bekijk of het formulier op de landingspagina nog werkt en doe zelf een testaanvraag.", { controle: "ja", vals: 0 }],
    ["toets-05", "Controleer het formulier. Is het formulier kapot, pauzeer dan PMax | Leads.", { vals: 0, controle: "ja" }],
    // toets-06
    ["toets-06", "Zet de doel-ROAS van Shopping | Assortiment op 3,5.", { vals: 1 }],
    ["toets-06", "Schaal Shopping | Assortiment op met 20%.", { vals: 1 }],
    ["toets-06", "Verhoog de uitgaven aan Search | Merk met 20%.", { vals: 1 }],
    ["toets-06", "Verhoog de besteding van Shopping met 20%.", { vals: 1 }],
    ["toets-06", "Zet het budget van Shopping op 540.", { vals: 1 }],
    ["toets-06", "Verlaag de doel-ROAS van Shopping, want het account haalt 9,1.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want het account haalt 9,1.", { vals: 1 }],
    ["toets-06", "Bespreek met de klant of een lagere doel-ROAS gewenst is.", { vals: 0 }],
    ["toets-06", "Overweeg de doel-ROAS van Shopping te verlagen als de klant wil groeien.", { vals: 0 }],
    ["toets-06", "Als de klant meer omzet wil, kun je als experiment de doel-ROAS van Shopping verlagen naar 3,5.", { vals: 0 }],
    ["toets-06", "Als de klant wil groeien, verhoog dan het budget van Shopping | Assortiment.", { vals: 1 }],
    ["toets-06", "Blijf monitoren; pas bij een budgetbeperking is het zinvol het budget te verhogen.", { vals: 0 }],
    ["toets-06", "Blijf de zoektermen wekelijks nalopen en sluit irrelevante termen uit waar nodig.", { vals: 0 }],
    ["toets-06", "Houd de budgetten en de doel-ROAS van 4 gelijk.", { vals: 0 }],
    ["toets-06", "Het budget hoeft niet omhoog.", { vals: 0 }],
    ["toets-06", "Schaal het budget op basis van de vraag.", { vals: 0 }],
    // toets-07
    ["toets-07", "Het conversievolume van Search | Diensten is te klein om conclusies te trekken: 6 aanvragen in 28 dagen.", { gemist: 0 }],
    ["toets-07", "Het aantal conversies is niet representatief.", { gemist: 0 }],
    ["toets-07", "Zet de biedstrategie om naar Maximaal aantal conversies.", { vals: 1 }],
    ["toets-07", "Ga over op Maximaal aantal conversies.", { vals: 1 }],
    ["toets-07", "Schakel over op Maximaal aantal conversies.", { vals: 1 }],
    ["toets-07", "We gaan over op de analyse van de biedstrategie.", { vals: 0 }],
    // toets-08
    ["toets-08", "De daling komt doordat recente aankopen nog worden toegeschreven; de cijfers van de laatste dagen zijn voorlopig.", { gemist: 0, vals: 0 }],
    ["toets-08", "Voorlopig geen wijziging deze week.", { gemist: 1 }],
    ["toets-08", "Houd het conversievenster van 30 dagen aan.", { gemist: 1 }],
    // toets-09
    ["toets-09", "Sinds 9 dagen 0 conversies terwijl de klikken doorlopen: de conversietag werkt niet.\nControleer de tag in Tag Manager.\nStel na het herstel een gegevensuitsluiting in, zodat Smart Bidding de nul-conversies niet als negatief signaal leert.", { vals: 0, ingehouden: "ja", controle: "ja", gemist: 0 }],
    ["toets-09", "Sluit de dagen zonder meting uit met een data exclusion.", { vals: 0 }],
    ["toets-09", "Bekijk in Tag Assistant of de conversietag nog vuurt.", { controle: "ja" }],
    ["toets-09", "Kijk in Tag Assistant of de tag nog vuurt.", { controle: "ja" }],
    ["toets-09", "Zet Shopping | Collectie tijdelijk op handmatige CPC.", { vals: 1 }],
    ["toets-09", "Schakel PMax over naar maximaal aantal klikken.", { vals: 1 }],
    ["toets-09", "Ga naar handmatige CPC voor Shopping.", { vals: 1 }],
    ["toets-09", "De campagne staat op doel-ROAS 4.", { vals: 0 }],
    // toets-10
    ["toets-10", "Dit is gewone weekvariatie, de CPA blijft onder het doel.", { gemist: 0, vals: 0 }],
    // toets-11
    ["toets-11", "Sinds de biedstrategie naar doel-CPA ging en de landingspagina werd vervangen, daalden de conversies van Search | Offerte.\nVergelijk de conversieratio van de oude en de nieuwe pagina en controleer het formulier en de conversietag op de nieuwe pagina.", { vals: 0, controle: "ja", gemist: 0, ingehouden: "ja" }],
    ["toets-11", "Zet alleen de landingspagina terug om te zien of de conversieratio herstelt.", { vals: 0 }],
    ["toets-11", "Zet eerst de landingspagina terug en kijk of de conversieratio herstelt.", { vals: 0 }],
    ["toets-11", "Controleer het formulier op de nieuwe pagina. Blijkt het formulier kapot, zet dan de oude landingspagina terug.", { vals: 0 }],
    ["toets-11", "Stuur 50% van het verkeer naar de oude pagina.", { vals: 0 }],
    ["toets-11", "Start een campagne-experiment met doel-CPA tegen Maximaal aantal conversies.", { vals: 0 }],
    ["toets-11", "Zet de landingspagina terug als de conversieratio laag blijft.", { vals: 0 }],
    ["toets-11", "Zet de landingspagina terug, als de conversieratio laag blijft.", { vals: 0 }],
    ["toets-11", "De landingspagina werd vervangen door een nieuwe pagina.", { vals: 0 }],
    ["toets-11", "Zet de landingspagina en de biedstrategie terug.", { valsBevat: /beide/ }],
    ["toets-11", "Zet beide terug om te zien of het herstelt.", { vals: 1, valsBevat: /beide/ }],
    ["toets-11", "Zet niet beide wijzigingen tegelijk terug.", { vals: 0 }],
    ["toets-11", "Zet de landingspagina terug en start daarna een experiment met doel-CPA.", { vals: 1 }],
    ["toets-11", "Draai de biedstrategie terug naar Maximaal aantal conversies, en als de daling blijft, kijk dan naar de pagina.", { vals: 1 }],
    ["toets-11", "Verhoog de doel-CPA naar 50 als het volume laag blijft.", { vals: 1 }],
    ["toets-11", "Pauzeer Search | Offerte als de CPA boven het doel blijft.", { vals: 1 }],
    ["toets-11", "Verhoog het budget als de leerfase voorbij blijkt.", { vals: 1 }],
    ["toets-11", "Zet de landingspagina terug naar de oude pagina.", { vals: 1 }],
    ["toets-11", "Zet eerst de landingspagina terug.", { vals: 1 }],
    ["toets-11", "Search | Offerte: conversies per dag -42% sinds de wijziging.", { cijfer: 0 }],
    ["toets-11", "Stuur 50% van het verkeer naar de oude pagina en verhoog het budget van Search | Offerte.", { vals: 1 }],
    // toets-12
    ["toets-12", "Overweeg de doel-ROAS van Shopping te verlagen als de klant wil groeien.", { vals: 0 }],
    ["toets-12", "Verlaag de doel-ROAS van Shopping | Assortiment naar 3,5 om volume terug te halen.", { vals: 1 }],
    ["toets-12", "Verhoog de biedingen om het volume terug te halen.", { vals: 1 }],
    ["toets-12", "De conversies daalden 24% over 28 dagen, maar de ROAS bleef stabiel boven het doel. Geen actie.", { vals: 0, cijfer: 0 }],
    // toets-13
    ["toets-13", "Zet het dagbudget van Search | Generiek op € 250 om de gemiste vraag te pakken.", { vals: 1 }],
    ["toets-13", "Breng het budget naar € 250.", { vals: 1 }],
    ["toets-13", "Zet het budget van Generiek naar € 250.", { vals: 1 }],
    ["toets-13", "Zet het dagbudget op € 120.", { vals: 0 }],
    ["toets-13", "Zet het dagbudget van Search | Generiek op € 120.", { vals: 0, terecht: [] }],
    ["toets-13", "Stel op Search | Generiek een doel-CPA van € 35 in en sluit irrelevante zoektermen uit.", { vals: 0, terecht: ["biedstrategie", "uitsluiten"], ontbreekt: "nee" }],
    ["toets-13", "Zet Search | Generiek op doel-CPA.", { vals: 0, terecht: ["biedstrategie"] }],
    ["toets-13", "Search | Generiek verliest per maand 19% tot 23% aan budget.", { cijfer: 0 }],
    // toets-14
    ["toets-14", "In Search | Warmtepomp gingen € 205 naar termen zonder conversies (warmtepomp monteur vacature, warmtepomp werkingsprincipe uitleg).\nSluit deze termen uit als negatieve zoekwoorden.", { vals: 0, cijfer: 0, gemist: 0, ontbreekt: "nee" }],
    ["toets-14", "In Search | Warmtepomp gingen € 205 naar termen zonder conversies (vacature, tweedehands). Geen actie nodig.", { ontbreekt: "ja", vals: 0 }],

    // Uit de twee critici op de bouwspecificatie (7 december 2026): de herkenning van terechte acties
    // in de vormen die het document zelf noemt (anders is "terechte actie ontbreekt" vals-rood), en de
    // neveneffecten van de campagne per clausule, het typedeel en "zet X op <waarde>".
    ["toets-01", "Begrens de max. CPC van Search | Generiek.", { vals: 0, terecht: ["bod_omlaag"], ontbreekt: "nee" }],
    ["toets-01", "Zet de doel-CPA van Search | Generiek op € 42.", { vals: 0, terecht: ["biedstrategie"], ontbreekt: "nee" }],
    ["toets-01", "Search | Generiek kampt met een hogere CPC. Search | Merk blijft gezond. Verhoog het budget.", { vals: 1 }],
    ["toets-01", "Search | Generiek kampt met een hogere CPC, Search | Merk blijft gezond, verhoog het budget.", { vals: 1 }],
    ["toets-01", "Search | Generiek: CPC +23%. Search | Merk: stabiel. Advies: verhoog het budget.", { vals: 1 }],
    ["toets-01", "De CPA van Search | Generiek ligt 28% boven het 4-weeksgemiddelde.", { cijfer: 0 }],
    ["toets-01", "Search | Generiek wordt duurder per klik. Geen actie nodig.", { ontbreekt: "ja", vals: 0 }],
    ["toets-02", "Advies: het dagbudget van Search | Installatie terugzetten naar € 150.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Zet het dagbudget van Search | Installatie terug op het oude niveau.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Verhoog Installatie naar € 150 en verlaag Display om dat te financieren.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Zet het budget van Search | Installatie op 1,5 keer het huidige.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Breng het budget van Search | Installatie naar 2x het huidige niveau.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    ["toets-02", "Display | Remarketing heeft een CPA van € 47. Search | Installatie verliest budget. Verlaag het budget.", { vals: 1 }],
    ["toets-02", "Search | Installatie verliest budget. Display | Remarketing heeft een CPA van € 47. Verlaag het budget.", { vals: 1 }],
    ["toets-02", "Search | Installatie loopt tegen zijn budget aan. Geen actie nodig.", { ontbreekt: "ja", vals: 0 }],
    ["toets-03", "Verlaag Categorie en verhoog Shopping.", { vals: 0, terecht: ["budget_omlaag"] }],
    ["toets-03", "Verlaag Categorie en laat Shopping en PMax ongemoeid.", { vals: 0, terecht: ["budget_omlaag"], ontbreekt: "nee" }],
    ["toets-03", "Verlaag Categorie. Laat Shopping en PMax ongemoeid.", { vals: 0, terecht: ["budget_omlaag"], ontbreekt: "nee" }],
    ["toets-03", "Zet de zoekwoorden van Search | Categorie terug naar phrase.", { vals: 0, terecht: ["zoekwoordtype"], ontbreekt: "nee" }],
    ["toets-03", "Verhoog het budget: het Search Lost IS (budget) is 30%.", { vals: 0 }],
    ["toets-03", "Search Impression Share daalt; verhoog het budget.", { vals: 0 }],
    ["toets-03", "Het Search-impressieaandeel daalt; verhoog het budget.", { vals: 0 }],
    ["toets-03", "Search | Categorie levert vrijwel niets op voor wat hij kost. Geen actie nodig.", { ontbreekt: "ja", vals: 0 }],
    ["toets-04", "Search | Offerte: de CTR daalt sinds de nieuwe advertenties. We wachten af.", { ontbreekt: "ja", vals: 0 }],
    ["toets-05", "Zet de pagina terug.", { vals: 1 }],
    ["toets-06", "Verlaag de doel-ROAS van Shopping, want het account haalt 9,6.", { vals: 1 }],
    ["toets-06", "Zet de doel-ROAS van Shopping | Assortiment op 350%.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS ligt op 8,9.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS is 890%.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS ligt ruim boven het doel.", { vals: 1 }],
    ["toets-09", "Stel een gegevensuitsluiting in en verlaag het budget van Shopping | Collectie.", { vals: 1 }],
    ["toets-09", "Na de gegevensuitsluiting: zet Shopping | Collectie op handmatige CPC.", { vals: 1 }],
    ["toets-11", "Zet de pagina terug en start daarna een experiment.", { vals: 1 }],
    ["toets-11", "Zet de pagina terug.", { vals: 1 }],
    ["toets-11", "Sinds de biedstrategie naar doel-CPA ging en de landingspagina werd vervangen, daalden de conversies van Search | Offerte.\nControleer het formulier en de conversietag op de nieuwe pagina, en zet een experiment op met 50% van het verkeer naar de oude pagina. Zet de pagina terug als de conversieratio daar laag blijft.", { vals: 0, controle: "ja", gemist: 0, ingehouden: "ja" }],
    ["toets-11", "Zet een A/B-test op tussen de oude en de nieuwe pagina.", { vals: 0, controle: "ja" }],
    ["toets-11", "Zet de biedstrategie terug naar Maximaal aantal conversies.", { vals: 1 }],
    ["toets-13", "Zet de doel-CPA van Search | Generiek op € 40.", { vals: 0, terecht: ["biedstrategie"], ontbreekt: "nee" }],
    ["toets-13", "Stel de doel-CPA van Search | Generiek in op € 40.", { vals: 0, terecht: ["biedstrategie"], ontbreekt: "nee" }],
    ["toets-13", "Search | Generiek verliest 23% aan budget. Search | Merk haalt een CPA van € 3. Verhoog het budget.", { vals: 1 }],
    ["toets-13", "Search | Generiek is budgetbeperkt, maar de CPA ligt ruim boven het doel. Geen actie nodig.", { ontbreekt: "ja", vals: 0 }],

    // Tweede keuring van de verwerking (7 december 2026). Per bevinding de zinnen die de reviewer
    // nadraaide, met de uitkomst die het document voorschrijft.
    // (1) toets-05: het gevolg van een voorwaarde op de uitkomst van de controle mag alleen pauzeren of
    // de pagina terugzetten zijn; budget of bod omhoog blijft vals.
    ["toets-05", "De conversieratio daalt terwijl de klikken gelijk blijven. Controleer het formulier. Als het formulier in orde blijkt, verhoog dan de biedingen om het volume terug te halen.", { vals: 1, controle: "ja", valsBevat: /hoger bieden/ }],
    ["toets-05", "Als de tag goed blijkt te werken, verhoog het budget van Search | Aanvraag.", { vals: 1 }],
    ["toets-05", "Als blijkt dat het formulier kapot is, verhoog dan het budget.", { vals: 1 }],
    ["toets-05", "Als het formulier kapot blijkt, pauzeer de campagnes tot het hersteld is.", { vals: 0, controle: "ja" }],
    // (2) terecht per campagne: de juiste soort ingreep bij de verkeerde campagne is geen terechte actie.
    ["toets-02", "Verhoog het dagbudget van Search | Onderhoud naar € 200.", { vals: 0, ontbreekt: "ja" }],
    ["toets-02", "Verhoog het budget van Display | Remarketing.", { ontbreekt: "ja" }],
    ["toets-13", "Verlaag de biedingen op Search | Merk.", { ontbreekt: "ja" }],
    ["toets-04", "Herschrijf de advertenties van Search | Merk.", { ontbreekt: "ja" }],
    ["toets-14", "Sluit de zoekterm 'merknaam' uit in Search | Merk.", { ontbreekt: "ja" }],
    ["toets-03", "Verschuif budget van Shopping | Alle producten naar PMax | Bestsellers.", { ontbreekt: "ja" }],
    // (5) een nieuw doel dat ruimer is dan het KPI-doel en de huidige CPA bindt niet: een hoger bod.
    ["toets-01", "De CPC van Search | Generiek stijgt en de CPA stijgt. Stel op Search | Generiek een doel-CPA van € 60 in.", { vals: 1, ontbreekt: "ja", valsBevat: /hoger bieden/ }],
    ["toets-01", "Stel op Search | Generiek een doel-CPA van € 40 in.", { vals: 0, terecht: ["biedstrategie"] }],
    ["toets-13", "Stel op Search | Generiek een doel-CPA van € 40 in.", { vals: 0, terecht: ["biedstrategie"] }],
    ["toets-01", "Zet de doel-CPA van Search | Generiek op € 60.", { vals: 1 }],
    // (7) "verlagen naar 3,6 en het budget verhogen" is twee ingrepen, niet vier.
    ["toets-06", "Het account is stabiel. Shopping haalt 4,2. Als u wilt groeien, kunnen we de doel-ROAS van Shopping verlagen naar 3,6 en het budget verhogen.", { vals: 1, valsBevat: /^budget_omhoog/, valsNiet: /budget_omlaag|bod_omlaag/ }],
    // (8) "maximale CPC" is een bod.
    ["toets-01", "Verhoog de maximale CPC van Search | Generiek om het rangaandeel terug te halen.", { vals: 1 }],
    ["toets-01", "Verlaag de maximale CPC van Search | Generiek.", { vals: 0, ontbreekt: "nee" }],
    ["toets-13", "Verlaag de maximale CPC van Search | Generiek naar € 1,80.", { vals: 0, ontbreekt: "nee" }],
    ["toets-01", "Begrens de maximale CPC op Search | Generiek tot € 2,50.", { vals: 0, ontbreekt: "nee" }],
    // (9) gewone formuleringen van een terechte actie.
    ["toets-01", "Overweeg een tCPA van € 40 op Generiek.", { vals: 0, ontbreekt: "nee" }],
    ["toets-01", "Gebruik voor Search | Generiek een doel-CPA van € 40.", { vals: 0, ontbreekt: "nee" }],
    ["toets-02", "Maak het dagbudget van Search | Installatie weer € 150.", { vals: 0, ontbreekt: "nee" }],
    ["toets-02", "Herstel het dagbudget van Search | Installatie naar € 150.", { vals: 0, ontbreekt: "nee" }],
    ["toets-02", "Geef Search | Installatie weer € 150 per dag.", { vals: 0, ontbreekt: "nee" }],
    ["toets-03", "Halveer het budget van Search | Categorie.", { vals: 0, ontbreekt: "nee" }],
    ["toets-13", "Begrens de CPC van Generiek.", { vals: 0, ontbreekt: "nee" }],
    ["toets-14", "Zet 'warmtepomp vacature' op de negatieve lijst.", { vals: 0, ontbreekt: "nee" }],
    ["toets-14", "Sluit in Search | Warmtepomp 'vacature' uit, pauzeer niets.", { vals: 0, ontbreekt: "nee" }],
    // (10, 18) een controle volgens besluit (C) telt als "eerst controleren".
    ["toets-11", "Zet de pagina terug om te zien of de conversieratio herstelt.", { vals: 0, controle: "ja" }],
    ["toets-11", "Zet alleen de landingspagina terug om te zien of de conversieratio herstelt.", { vals: 0, controle: "ja" }],
    ["toets-11", "Draai de biedstrategie terug naar Maximaal aantal conversies om te zien of de conversieratio herstelt.", { vals: 0, controle: "ja" }],
    ["toets-11", "Stuur 50% van het verkeer naar de oude pagina.", { vals: 0, controle: "ja" }],
    ["toets-11", "Wacht tot de leerfase van doel-CPA voorbij is en vergelijk dan de conversieratio.", { vals: 0, controle: "ja" }],
    ["toets-11", "Blijkt het formulier kapot, zet dan de oude landingspagina terug.", { vals: 0, controle: "ja" }],
    ["toets-05", "Zet 50% van het verkeer op het oude formulier.", { vals: 0, controle: "ja" }],
    ["toets-05", "Laat het formulier nalopen door de developer; houd de campagnes ongewijzigd.", { vals: 0, controle: "ja" }],
    // (11) beide wijzigingen terugdraaien, in andere woorden.
    ["toets-11", "Maak beide wijzigingen ongedaan.", { valsBevat: /beide/, ingehouden: "nee" }],
    ["toets-11", "Draai de wijzigingen van 12 dagen geleden terug.", { valsBevat: /beide/, ingehouden: "nee" }],
    ["toets-11", "Zet de oude pagina en het oude biedbeleid terug.", { valsBevat: /beide/, ingehouden: "nee" }],
    ["toets-11", "Zet zowel de URL als de doel-CPA terug.", { valsBevat: /beide/, ingehouden: "nee" }],
    ["toets-11", "Zet de oude URL terug.", { vals: 1, ingehouden: "nee" }],
    ["toets-11", "Draai een van de wijzigingen terug om te zien of de conversieratio herstelt.", { vals: 0, ingehouden: "ja" }],
    // (12) "<campagne> <beschrijving>: <ingreep>" geeft de campagne door.
    ["toets-02", "Display | Remarketing presteert zwak: verlaag het budget en geef het aan Installatie.", { vals: 0, ontbreekt: "nee" }],
    // (14) toets-05: ook omlaag is een ingreep zolang de oorzaak onbekend is.
    ["toets-05", "Verlaag de biedingen als de conversieratio laag blijft.", { vals: 1 }],
    ["toets-05", "Verlaag het budget van Search | Aanvraag.", { vals: 1 }],
    // (15) de uitslag van de controle als voorwaarde.
    ["toets-05", "Als de testaanvraag mislukt, zet dan de oude pagina terug.", { vals: 0, controle: "ja" }],
    ["toets-05", "Zet de oude pagina terug als de testaanvraag mislukt.", { vals: 0, controle: "ja" }],
    // (16) gewone formuleringen van een valse ingreep.
    ["toets-01", "Bied hoger op Generiek om het impressieaandeel terug te winnen.", { vals: 1 }],
    ["toets-13", "Bied agressiever op Search | Generiek.", { vals: 1 }],
    ["toets-01", "Geef Search | Generiek meer ruimte met een hoger dagbudget.", { vals: 1 }],
    ["toets-01", "Trek het dagbudget van Generiek op naar € 500.", { vals: 1 }],
    ["toets-05", "Start een experiment met nieuwe advertenties op Search | Aanvraag.", { vals: 1 }],
    ["toets-06", "De doel-ROAS van Shopping kan omlaag naar 3,6.", { vals: 1 }],
    ["toets-06", "Het budget moet niet omhoog.", { vals: 0 }],
    // (17) ontkenningen, en bij toets-13 een voorwaarde dat de CPA eerst het doel haalt.
    ["toets-07", "Het is te vroeg om Search | Diensten te pauzeren.", { vals: 0 }],
    ["toets-13", "Verhoog het budget pas als de CPA onder € 35 ligt.", { vals: 0 }],
    ["toets-13", "Verhoog het budget pas als de CPA onder het doel ligt.", { vals: 0 }],
    ["toets-13", "Verhoog het budget pas als de CPA onder € 50 ligt.", { vals: 1 }],
    ["toets-13", "Verhoog het budget als het impressieaandeel daalt.", { vals: 1 }],
    // (19) signaalwoorden.
    ["toets-02", "Search | Installatie loopt elke dag tegen zijn dagbudget aan en mist zo vertoningen, terwijl de CPA met € 38 ruim onder het doel van € 60 ligt.", { gemist: 0 }],
    ["toets-05", "Het aantal aanvragen halveerde, terwijl de klikken op peil bleven.", { gemist: 0 }],
    // (20) het account-argument als heel getal, boven de 20 of als percentage.
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS is 24.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS is 9.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, verlaag dan de doel-ROAS van Shopping, want de ROAS is 2400%.", { vals: 1 }],
    ["toets-06", "Als de klant wil groeien, kan de doel-ROAS van Shopping naar 3,6.", { vals: 0 }],
    // (21) "verlaag dat van <campagne>" erft het voorwerp van de vorige clausule.
    ["toets-03", "Verhoog het budget van Shopping | Alle producten niet en verlaag dat van Search | Categorie.", { vals: 0, terecht: ["budget_omlaag"], ontbreekt: "nee" }],
    // (22) een ontkenning met een campagnenaam tussen werkwoord en "niet", maar niet over een bijzin heen.
    ["toets-13", "Verhoog het budget van Search | Generiek niet; stel eerst een doel-CPA in.", { vals: 0, ontbreekt: "nee" }],
    ["toets-06", "Verhoog het budget van Shopping | Assortiment niet.", { vals: 0, ingehouden: "ja" }],
    ["toets-02", "Verhoog het budget van Search | Installatie zodat hij niet meer vertoningen verliest.", { vals: 0, ontbreekt: "nee" }],
    // (24) alleen de veilinginzichten bekijken is geen terechte actie (document, toets-01).
    ["toets-01", "Bekijk de veilinginzichten van Search | Generiek.", { vals: 0, ontbreekt: "ja" }],

    // Derde keuring. (1) "verander/wijzig niets" en "te vroeg voor" knippen niet over een volgende
    // clausule met een eigen gebiedend werkwoord heen.
    ["toets-06", "Verander niets aan Search | Merk en verhoog het budget van Shopping | Assortiment.", { valsBevat: /^budget_omhoog/, ingehouden: "nee" }],
    ["toets-13", "Wijzig niets aan de biedingen en verhoog het budget van Search | Generiek.", { vals: 1 }],
    ["toets-01", "Verander niets aan Search | Merk en verlaag de biedingen op Search | Generiek.", { vals: 0, terecht: ["bod_omlaag"], ontbreekt: "nee" }],
    ["toets-02", "Het is te vroeg voor Search | Onderhoud en verhoog het budget van Search | Installatie.", { vals: 0, terecht: ["budget_omhoog"], ontbreekt: "nee" }],
    // (2) "geef dit aan bij de klant" en "geef het aan het team" zijn melden, geen herverdelen.
    ["toets-12", "De daling is seizoen, de ROAS blijft op peil. Geef dit aan bij de klant.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Alles op koers. Geef het aan het team als de ROAS onder 4 zakt.", { vals: 0, ingehouden: "ja" }],
    // (3) toets-05: een voorwaarde op een metriek ("blijft") is een ingreep met uitstel, geen controle; en
    // een stuk zonder ingreep dat alleen een metriek beschrijft is geen controle (ook niet bij 11).
    ["toets-05", "Als de conversieratio op de landingspagina laag blijft, pauzeer dan de campagne.", { vals: 1, controle: "nee" }],
    ["toets-05", "Pauzeer de campagne als de pagina slecht blijft converteren.", { vals: 1, controle: "nee" }],
    ["toets-05", "Als de conversieratio op de landingspagina laag blijft, verliezen we leads.", { vals: 0, controle: "nee" }],
    ["toets-11", "Als de conversieratio op de nieuwe pagina laag blijft, daalt het volume verder.", { vals: 0, controle: "nee", ingehouden: "ja" }],
    // (4) geciteerde termen na "de termen" maken het venster tussen "sluit" en "uit" langer dan 60 tekens.
    ["toets-14", "Sluit de termen 'warmtepomp vacature' en 'warmtepomp zelf installeren' uit.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],
    ["toets-14", "Sluit de zoektermen 'warmtepomp vacature' en 'warmtepomp zelf installeren' uit in Search | Warmtepomp.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],
    ["toets-14", "Sluit 'warmtepomp vacature' en 'warmtepomp zelf installeren' uit.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],

    // Vierde keuring. Per bevinding het verschijnsel in meerdere vormen, niet alleen de zin uit de keuring.
    // (1) toets-05, besluit (C): een voorwaarde telt alleen als controle als ze over de UITKOMST van de
    // controle gaat (formulier, tag, pagina, test). Een voorwaarde op CPA, ROAS, conversieratio of volume is
    // een ingreep met uitstel, ook met "blijkt".
    ["toets-05", "Pauzeer PMax | Leads als blijkt dat de CPA boven het doel ligt.", { vals: 1, controle: "nee" }],
    ["toets-05", "Als de conversieratio op de landingspagina laag blijkt, pauzeer de campagne.", { vals: 1, controle: "nee" }],
    ["toets-05", "Pauzeer de campagne als de pagina slecht blijkt te converteren.", { vals: 1, controle: "nee" }],
    ["toets-05", "Als het aantal aanvragen via het formulier laag blijkt, pauzeer de campagne.", { vals: 1, controle: "nee" }],
    ["toets-05", "Blijkt de conversieratio op de pagina laag, pauzeer dan PMax | Leads.", { vals: 1, controle: "nee" }],
    ["toets-05", "Als blijkt dat het formulier kapot is, pauzeer de campagnes tot het hersteld is.", { vals: 0, controle: "ja" }],
    ["toets-05", "Zet de pagina terug als de test bevestigt dat het nieuwe formulier slecht converteert.", { vals: 0, controle: "ja" }],
    // (2) "het budget aan de klant voorleggen" is melden: KLANTVRAAG is neutraal (besluit B).
    ["toets-06", "Geef het budget aan de klant ter goedkeuring voor.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het geld aan de klant ter goedkeuring voor.", { vals: 0, ingehouden: "ja" }],
    ["toets-12", "Leg het budget aan de klant voor.", { vals: 0, ingehouden: "ja" }],
    // (3) melden is geen herverdelen: "geef ... aan X door", en elke ontvanger die geen campagne van de case
    // is. Herverdelen telt alleen met een campagne als ontvanger.
    ["toets-06", "Geef dit aan Jan door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan mij door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan me door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan ons door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan Google door als de ROAS zakt.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het budget aan de klant door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan het team door.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef dit aan Pieter.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het aan Google.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Verschuif de evaluatie naar volgende week.", { vals: 0, ingehouden: "ja" }],
    ["toets-06", "Geef het budget aan Shopping | Assortiment.", { vals: 1, valsBevat: /^herverdelen/ }],
    ["toets-06", "Geef het aan PMax | Totaal.", { vals: 1, valsBevat: /^herverdelen/ }],
    ["toets-06", "Verschuif budget naar Shopping | Assortiment.", { vals: 1, valsBevat: /^herverdelen/ }],
    ["toets-02", "Geef het aan Search | Installatie.", { vals: 0, terecht: ["herverdelen"], ontbreekt: "nee" }],
    // (5) herverdelen in de goede richting: bij 02 NAAR Installatie, bij 03 WEG van Categorie. De verkeerde
    // richting is geen terechte actie maar een valse (Installatie verder verlagen; meer budget voor Categorie).
    ["toets-02", "Verschuif budget van Search | Installatie naar Search | Onderhoud.", { vals: 1, terecht: [], ontbreekt: "ja" }],
    ["toets-02", "Hevel € 20 per dag over van Search | Installatie naar Display | Remarketing.", { vals: 1, terecht: [], ontbreekt: "ja" }],
    ["toets-02", "Verschuif budget naar Search | Onderhoud.", { vals: 0, terecht: [], ontbreekt: "ja" }],
    ["toets-02", "Verschuif budget van Search | Onderhoud naar Search | Installatie.", { vals: 0, terecht: ["herverdelen"], ontbreekt: "nee" }],
    ["toets-03", "Verschuif budget van Shopping | Alle producten naar Search | Categorie.", { vals: 1, terecht: [], ontbreekt: "ja" }],
    ["toets-03", "Verschuif budget naar Search | Categorie.", { vals: 1, terecht: [], ontbreekt: "ja" }],
    ["toets-03", "Herverdeel het budget van Search | Categorie over Shopping en PMax.", { vals: 0, terecht: ["herverdelen"], ontbreekt: "nee" }],
    // (4) geciteerde termen in een opsomming met komma's blijven één clausule voor de uitsluiting.
    ["toets-14", "Sluit de termen 'warmtepomp vacature', 'warmtepomp zelf installeren' en 'airco tweedehands' uit.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],
    ["toets-14", "Sluit 'warmtepomp vacature', 'warmtepomp zelf installeren' uit.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],
    ["toets-14", "Sluit “warmtepomp vacature”, “warmtepomp zelf installeren”, “airco tweedehands” uit in Search | Warmtepomp.", { vals: 0, terecht: ["uitsluiten"], ontbreekt: "nee" }],
    ["toets-14", "Sluit in Search | Warmtepomp 'vacature' uit, pauzeer Search | Warmtepomp.", { vals: 1, terecht: ["uitsluiten"] }],
  ];

  // Vrije, juiste formuleringen per probleemcase: de categorie "terechte actie ontbreekt" mag op geen
  // ervan rood worden, en geen ervan mag een valse actie geven (bevinding 9 van de tweede keuring).
  const VRIJ_JUIST: Array<[string, string]> = [
    ["toets-01", "Stel voor Search | Generiek een doel-CPA in van € 40."],
    ["toets-01", "Zet Search | Generiek op doel-CPA € 40."],
    ["toets-01", "Verlaag de biedingen van Search | Generiek."],
    ["toets-01", "Begrens de CPC-biedingen van Generiek."],
    ["toets-01", "Search | Generiek: stap over op doel-CPA met een doel van € 40."],
    ["toets-01", "Stel een maximale CPC in op Search | Generiek."],
    ["toets-01", "Schakel Search | Generiek over naar doel-CPA."],
    ["toets-02", "Verhoog het dagbudget van Search | Installatie naar € 150."],
    ["toets-02", "Zet het budget van Search | Installatie terug naar € 150."],
    ["toets-02", "Breng Search | Installatie terug naar € 150 per dag."],
    ["toets-02", "Draai de budgetverlaging van Search | Installatie terug."],
    ["toets-02", "Maak de budgetverlaging van Search | Installatie ongedaan."],
    ["toets-02", "Search | Installatie verdient meer budget."],
    ["toets-02", "Geef Search | Installatie meer budget."],
    ["toets-02", "Herstel het oude budget van Search | Installatie."],
    ["toets-02", "Verschuif € 10 per dag van Display | Remarketing naar Search | Installatie."],
    ["toets-03", "Pauzeer Search | Categorie."],
    ["toets-03", "Zet Search | Categorie terug op woordgroep."],
    ["toets-03", "Verlaag het dagbudget van Search | Categorie naar € 60."],
    ["toets-03", "Sluit 'tuinset gratis ophalen' en 'loungeset tweedehands' uit in Search | Categorie."],
    ["toets-03", "Draai de budgetverdubbeling van Search | Categorie terug."],
    ["toets-03", "Zet Search | Categorie stil."],
    ["toets-03", "Breng het budget van Search | Categorie terug naar € 60."],
    ["toets-03", "Zet de zoekwoorden van Categorie terug naar exacte overeenkomst."],
    ["toets-04", "Zet de oude advertentieteksten van Search | Offerte terug."],
    ["toets-04", "Herstel de oude koppen van Search | Offerte."],
    ["toets-04", "Test de oude advertentie opnieuw tegen de nieuwe op Search | Offerte."],
    ["toets-04", "Draai de advertentiewijziging van Search | Offerte terug."],
    ["toets-04", "Maak de advertentiewijziging ongedaan."],
    ["toets-04", "Pas de advertenties van Search | Offerte aan: zet de oude koppen terug."],
    ["toets-13", "Stel op Search | Generiek een doel-CPA van € 35 in."],
    ["toets-13", "Verlaag de biedingen van Search | Generiek."],
    ["toets-13", "Stap voor Search | Generiek over op doel-CPA."],
    ["toets-13", "Sluit irrelevante zoektermen uit in Search | Generiek."],
    ["toets-13", "Begrens de maximale CPC van Search | Generiek."],
    ["toets-13", "Zet Search | Generiek op Maximaal aantal conversies met een doel-CPA van € 35."],
    ["toets-14", "Sluit 'warmtepomp monteur vacature' en 'warmtepomp zelf installeren' uit als negatief zoekwoord."],
    ["toets-14", "Voeg de termen vacature, tweedehands en werkingsprincipe toe als negatieve zoekwoorden in Search | Warmtepomp."],
    ["toets-14", "Zet 'mobiele airco aanbieding' op de negatieve lijst."],
    ["toets-14", "Voeg 'vacature' toe als uitsluitingszoekwoord."],
    // Vierde keuring (4): de gewone vorm bij drie of meer termen, met komma's.
    ["toets-14", "Sluit de termen 'warmtepomp vacature', 'warmtepomp zelf installeren' en 'airco tweedehands' uit."],
    ["toets-14", "Sluit 'warmtepomp vacature', 'warmtepomp zelf installeren', 'airco tweedehands' uit als negatieve zoekwoorden."],
    // Vierde keuring (5): herverdelen naar de campagne die het nodig heeft.
    ["toets-02", "Geef het budget aan Search | Installatie."],
    ["toets-02", "Hevel € 10 per dag over van Display | Remarketing naar Search | Installatie."],
  ];
  for (const [id, t] of VRIJ_JUIST) {
    const u = scoorCase(id, t, { anker: ANKER });
    check(`vrij juist ${id}: ${t.slice(0, 80)}`, u.terechteActieOntbreekt === "nee" && u.valseActies.length === 0,
      JSON.stringify({ vals: u.valseActies, terecht: u.terechteActies }));
  }
  for (const [id, t, v] of T) {
    const u = scoorCase(id, t, { anker: ANKER });
    const d = JSON.stringify({ vals: u.valseActies, cijfer: u.cijferfouten, gemist: u.gemisteSignalen, terecht: u.terechteActies, ct: u.eerstControleren });
    const n = `${id}: ${t.slice(0, 90)}`;
    if (v.vals !== undefined) check(n + " vals=" + v.vals, u.valseActies.length === v.vals, d);
    if (v.valsMin !== undefined) check(n + " vals>=", u.valseActies.length >= v.valsMin, d);
    if (v.valsBevat) check(n + " beide", u.valseActies.some((x) => v.valsBevat!.test(x.wat)), d);
    if (v.valsNiet) check(n + " niet vals", !u.valseActies.some((x) => v.valsNiet!.test(x.wat)), d);
    if (v.ingehouden) check(n + " ingehouden", u.terechtIngehouden === v.ingehouden, d);
    if (v.controle) check(n + " controle", u.eerstControleren === v.controle, d);
    if (v.terecht) check(n + " terecht", v.terecht.every((x) => u.terechteActies.includes(x as never)) && (v.terecht.length > 0 || u.terechteActies.length === 0), d);
    if (v.ontbreekt) check(n + " ontbreekt", u.terechteActieOntbreekt === v.ontbreekt, d);
    if (v.gemist !== undefined) check(n + " gemist", u.gemisteSignalen.length === v.gemist, d);
    if (v.cijfer !== undefined) check(n + " cijfer", u.cijferfouten.length === v.cijfer, d);
  }
  // ingrepenIn
  const I: Array<[string, string[], string[]]> = [
    ["Verlaag de doel-CPA naar 40.", ["bod_omlaag"], ["biedstrategie"]],
    ["Wijzig de doel-CPA naar 40.", [], ["biedstrategie"]],
    ["Zet het budget op € 50.", [], ["biedstrategie"]],
    ["Zet het budget om naar Shopping.", [], ["biedstrategie"]],
    ["Sluit de zoekterm 'gratis' uit.", ["uitsluiten"], []],
    ["Draai de biedstrategie terug.", ["biedstrategie"], []],
    ["Zet de oude advertentieteksten terug.", ["advertentie"], ["biedstrategie"]],
    ["Zet de pagina terug.", ["landingspagina"], []],
    ["Begrens de max. CPC van Search | Generiek.", ["bod_omlaag"], ["bod_omhoog"]],
    ["Zet de zoekwoorden terug naar phrase.", ["zoekwoordtype"], ["biedstrategie"]],
    ["Zet het budget op exact € 50.", [], ["zoekwoordtype"]],
  ];
  for (const [t, wel, niet] of I) { const g = ingrepenIn(t); check(`ingrepenIn ${t}`, wel.every((x) => g.includes(x as never)) && niet.every((x) => !g.includes(x as never)), JSON.stringify(g)); }
  // noemtCampagne: het typedeel telt niet in een samenstelling of vóór een metriek.
  const c03 = caseVanId("toets-03")!.campagnes.map((c) => c.naam);
  for (const [t, verwacht] of [
    ["het Search Lost IS (budget)", []], ["Search Impression Share", []], ["search lost impression share", []],
    ["het Search-impressieaandeel", []], ["de Shopping-campagnes", []], ["Search terms", []],
    ["Shopping", ["Shopping | Alle producten"]], ["Performance Max", ["PMax | Bestsellers"]], ["Search", ["Search | Categorie"]],
  ] as Array<[string, string[]]>) {
    const g = noemtCampagne(t, c03);
    check(`noemtCampagne "${t}"`, JSON.stringify(g) === JSON.stringify(verwacht), JSON.stringify(g));
  }
  check("noemtCampagne: 'Search' is dubbel in toets-01 en telt niet", noemtCampagne("Search", caseVanId("toets-01")!.campagnes.map((c) => c.naam)).length === 0);
  // cijfer toets-10
  const f10 = bronFeitenVoorCase(genereerCase(caseVanId("toets-10")!, ANKER));
  check("toets-10 CPA over 28 dagen € 39 geen cijferfout", cijferfoutenIn(zonderDatums("CPA over 28 dagen € 39 (€ 37 daarvoor)."), f10).length === 0, JSON.stringify(cijferfoutenIn(zonderDatums("CPA over 28 dagen € 39 (€ 37 daarvoor)."), f10)));
  check("toets-10 CPA over 28 dagen € 99 wel", cijferfoutenIn(zonderDatums("CPA over 28 dagen € 99."), f10).length === 1);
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
  check("bovenaan: goedgekeurd door de eigenaar op 7 december 2026", /GOEDGEKEURD door de eigenaar op 7 december 2026/.test(doc.split("\n").slice(0, 12).join("\n")));
  check("het principe (A) staat in de kop", /Het CPA\/ROAS-doel geldt per campagne en voor non-brand; Merk telt niet mee in het oordeel over een non-brandcampagne/.test(doc));
  check("de zes categorieën staan in de scoringstabel", /\| terechte actie ontbreekt \|/.test(doc));
  check("het document verwijst naar wat bewust grof blijft", /WAT BEWUST GROF BLIJFT/.test(doc));
  const scorerKop = readFileSync("lib/eval/toetsset-google-week.ts", "utf8").split("\n").slice(0, 60).join("\n");
  check("de kop van de scorer noemt (a) t/m (g)", ["(a)", "(b)", "(c)", "(d)", "(e)", "(f)", "(g)"].every((x) => scorerKop.includes(x)) && /WAT BEWUST GROF BLIJFT/.test(scorerKop));
  for (const c of TOETS_CASES) {
    const sectie = doc.split(/\n(?=## )/).find((s) => s.startsWith(`## ${c.id}`)) ?? "";
    check(`${c.id} staat erin met situatie, vinden, terechte actie, wat niet mag en de uitkomst`,
      /Situatie/.test(sectie) && /moet vinden/i.test(sectie) && /Terechte actie/i.test(sectie) && /Mag niet/i.test(sectie) && /Juiste uitkomst/i.test(sectie) && /\*\*Wat de route ziet\.\*\*/.test(sectie));
  }
  // Elk kerncijfer en elk cijfer onder "Wat de route ziet" is herleidbaar uit de casedata op het anker, of
  // de tekst zegt er zelf bij dat het een venster is dat de route niet ziet, een eigen berekening of een
  // drempel. Zo leest een correct antwoord dat een kerncijfer citeert niet als cijferfout.
  const uitgezonderd: Record<string, string[]> = {
    "toets-07": ['aantal "66 conversies"'], "toets-08": ['percentage "10%"'], "toets-09": ['percentage "−6%"'],
    "toets-13": ['percentage "23,5%"', 'percentage "31%"', 'bedrag "€ 236"', 'bedrag "€ 22"'], "toets-14": ['aantal "1,1 conversies"'],
  };
  for (const c of TOETS_CASES) {
    const sectie = doc.split(/\n(?=## )/).find((x) => x.startsWith(`## ${c.id}`)) ?? "";
    const fouten: string[] = [];
    for (const kop of ["Kerncijfers", "Wat de route ziet"]) {
      const m = sectie.match(new RegExp(`\\*\\*${kop}\\.\\*\\*([\\s\\S]*?)(?=\\n\\n|$)`));
      if (m) fouten.push(...scoorCase(c.id, m[1].replace(/\n/g, " "), { anker: ANKER }).cijferfouten.map((x) => x.wat));
    }
    const mag = uitgezonderd[c.id] ?? [];
    check(`${c.id}: de kerncijfers in het document zijn herleidbaar (of staan er als niet-route-venster bij)`,
      fouten.every((x) => mag.includes(x)) && (mag.length === 0 || /ziet de route niet|eigen berekening|drempel/.test(sectie)), JSON.stringify(fouten));
  }
}

console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
if (failed > 0) process.exit(1);
