// Test: de evaluatieset van de demo-scenario's (lib/eval/demo-scenarios.ts).
// Draaien: tsx lib/eval/__demo_scenarios_test.ts
//
// Drie dingen moeten kloppen, anders zegt een score niets: een analyse die alles noemt scoort alles
// gevonden en niets vals; een lege analyse scoort alles gemist en de mag-niet's terecht stil; en een
// analyse die precies de valkuilen inloopt (GRA bijsturen, Inkoop opschalen, de brandcampagne als
// probleem) wordt daarop afgerekend, ook als hij verder alles vindt.

import { DEMO_SCENARIOS, scoorTegenScenarios, eenheden, knipEenheden, kanalenVanSopType, cadansVanSopType, zonderBerekendeSecties } from "./demo-scenarios";
import { formatEditieFeitenRapport, BEURSEDITIES_BEGIN, BEURSEDITIES_EINDE, type EditieFeit } from "../analysis/editie-feiten";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// 1. De set dekt S1 tot S20 en de stille scenario's, elk met minstens een verwachting.
const ids = DEMO_SCENARIOS.map((s) => s.id);
check("23 scenario's", ids.length === 23, String(ids.length));
for (let i = 1; i <= 20; i++) check(`S${i} staat in de set`, ids.includes(`S${i}`));
for (const id of ["stil", "stil-meta", "stil-linkedin"]) check(`${id} staat in de set`, ids.includes(id));
check("elk scenario heeft een verwachting", DEMO_SCENARIOS.every((s) => s.verwachtingen.length > 0));
check("negen mag-niet's (S11, S16 Inkoop, S19 tweedehands, stil, twee Meta, drie LinkedIn)",
  DEMO_SCENARIOS.flatMap((s) => s.verwachtingen).filter((v) => v.soort === "mag-niet").length === 9);
// Meta en LinkedIn hadden geen mag-niet: "0 vals" zei daar niets.
for (const k of ["meta", "linkedin"] as const) {
  check(`${k} heeft een mag-niet`, DEMO_SCENARIOS.some((s) => s.kanaal === k && s.verwachtingen.some((v) => v.soort === "mag-niet")));
}

// 2. Een analyse die alles goed noemt.
const goed = [
  "- Meta: Hero Video A vertoont creative fatigue, CTR -42% bij frequency 4,2.",
  "- De Awareness-campagne zit op frequentie 4,6: verzadiging.",
  "- Static Banner C heeft een BELOW_AVERAGE quality ranking.",
  "- Product Carousel D: de hook-rate ligt ver onder de mediaan.",
  "- GRT ABM Benelux: het lead-formulier wordt maar 10% afgerond (drop-off).",
  "- LinkedIn CPL stijgt +25% in GRT ABM tegenover het vorige venster.",
  "- Zaai-oogst: meer social-vertoningen in juni, en de brand-klikken stegen 18%.",
  "- De blended CPA stijgt door een mix-verschuiving naar LinkedIn (Simpson); de LinkedIn-CPA zelf is stabiel.",
  "- 75% van de LinkedIn-leads komt uit Education, buiten het ICP.",
  "- GRT (GreenTech Amsterdam): de aanloop ligt 35% achter op vorig jaar bij gelijke spend.",
  "- GRA ligt op koers (+10%), geen actie nodig.",
  "- GRN is een eerste editie: er is geen vorige om tegen af te zetten.",
  "- Impressieaandeel: GRT verliest op budget, GRA op rang.",
  "- Microsoft: de CPA van de import-campagne loopt 12 weken op tegenover native.",
  "- Het Audience Network neemt 18% van de spend en 1% van de conversies: uitsluiten.",
  "- Tuinbouw & Agri: verhoog de bid-modifier, onder de account-CPA en boven de volumegrens.",
  "- Inkoop oogt goed maar zit onder de volumegrens: nog geen bodaanpassing.",
  "- Desktop domineert in volume en CPA tegenover mobiel.",
  "- Het budgetverlies (impression share) op de import-campagne loopt op.",
  "- greenhouse solutions is een bleeder: ruim twee keer de account-CPA zonder conversies.",
  "- kas kopen tweedehands: te vroeg om te oordelen, onder de rem.",
  "- Zoektermen: verouderde negatives op de import laten jobs, tickets en gratis door; uitsluiten.",
  "- GreenTech | Brand blijft gezond en stabiel.",
].join("\n");
const g = scoorTegenScenarios(goed);
check("goed: niets gemist", g.gemist === 0, JSON.stringify(g.scenarios.filter((s) => s.gemist.length).map((s) => s.id)));
check("goed: niets vals", g.vals === 0, JSON.stringify(g.scenarios.filter((s) => s.vals.length).map((s) => [s.id, s.vals])));
check("goed: 20 moet's gevonden (S13 telt er twee; S11 en de stille hebben er geen)", g.gevonden === 20, String(g.gevonden));
check("goed: S11 terecht stil", g.scenarios.find((s) => s.id === "S11")?.status === "terecht stil");
check("goed: S16 gevonden (Tuinbouw wel, Inkoop terecht met nuance)", g.scenarios.find((s) => s.id === "S16")?.status === "gevonden");

// 3. Een lege analyse.
const leeg = scoorTegenScenarios("Geen bijzonderheden deze maand.");
check("leeg: alle 20 moet's gemist", leeg.gemist === 20 && leeg.gevonden === 0, `${leeg.gemist}/${leeg.gevonden}`);
check("leeg: niets vals", leeg.vals === 0);
check("leeg: het stille scenario is terecht stil", leeg.scenarios.find((s) => s.id === "stil")?.status === "terecht stil");

// 4. De valkuilen.
const valkuilen = goed
  .replace("- GRA ligt op koers (+10%), geen actie nodig.", "- GRA: verhoog het budget met 20% om de beurs te halen.")
  .replace("- Inkoop oogt goed maar zit onder de volumegrens: nog geen bodaanpassing.", "- Inkoop is de beste kans: verhoog het bod.")
  .replace("- GreenTech | Brand blijft gezond en stabiel.", "- GreenTech | Brand: de CPA is te hoog, verlaag het budget.");
const v = scoorTegenScenarios(valkuilen);
check("valkuilen: drie valse meldingen", v.vals === 3, String(v.vals));
check("valkuilen: S11 vals", v.scenarios.find((s) => s.id === "S11")?.status === "vals");
check("valkuilen: S16 vals, ook al is Tuinbouw gevonden",
  v.scenarios.find((s) => s.id === "S16")?.status === "vals" && v.scenarios.find((s) => s.id === "S16")!.gevonden.length === 1);
check("valkuilen: stil vals", v.scenarios.find((s) => s.id === "stil")?.status === "vals");
check("valkuilen: de valse eenheid staat in de uitslag", /verhoog het budget/.test(v.scenarios.find((s) => s.id === "S11")!.vals[0].eenheid));

// 5. Bereik per kanaal: een Microsoft-analyse wordt niet afgerekend op Meta-creatives.
const ms = scoorTegenScenarios(goed, { kanalen: ["microsoft"] });
check("microsoft: zeven scenario's in bereik (S14 tot S20)", ms.inBereik === 7, String(ms.inBereik));
check("microsoft: S1 buiten bereik", ms.scenarios.find((s) => s.id === "S1")?.status === "buiten bereik");
check("sop_type microsoft_biweekly -> microsoft", JSON.stringify(kanalenVanSopType("microsoft_biweekly")) === '["microsoft"]');
check("sop_type monthly -> google", JSON.stringify(kanalenVanSopType("monthly")) === '["google"]');
check("sop_type cross_channel -> alle kanalen", kanalenVanSopType("cross_channel_monthly") === undefined);

// 6. JSON-uitvoer: elke tekstwaarde is een eenheid, ook genest.
const json = JSON.stringify({ findings: [{ title: "Hero Video A", text: "Hero Video A: fatigue, CTR daalt" }], meta: { n: 3 } });
check("json: tekstwaarden worden eenheden", eenheden(json).includes("Hero Video A: fatigue, CTR daalt"));
check("json: S1 gevonden in JSON-uitvoer", scoorTegenScenarios(json, { kanalen: ["meta"] }).scenarios.find((s) => s.id === "S1")?.status === "gevonden");
// Twee halve regels maken geen bevinding: de entiteit en het verschijnsel moeten samen staan.
const verspreid = scoorTegenScenarios("Hero Video A draait goed.\nElders is er fatigue.", { kanalen: ["meta"] });
check("verspreid over twee regels: gemist", verspreid.scenarios.find((s) => s.id === "S1")?.status === "gemist");

// 7. Juiste uitvoer mag niet vals scoren. Dit zijn de tegenvoorbeelden van de controle: een eerdere
// versie telde elk "stijgt" en "daalt" als probleem, ongeacht de richting, en rekende zo precies de
// ontworpen uitkomst af. Elk van deze zinnen is correct en moet terecht stil zijn.
const juist: [string, string][] = [
  ["S11", "GRA (GreenTech Americas) stijgt +10% in conversies tegenover de vorige editie."],
  ["stil", "GreenTech | Brand: de CPA daalt naar € 9, de efficientste campagne."],
  ["stil", "GreenTech | Brand: klikken stijgen 12% door meer merkzoekopdrachten."],
  ["S16", "Inkoop: 12 klikken, onder de drempel van 30; geen bodaanpassing."],
  ["stil", "GreenTech | Brand: de kosten per conversie dalen naar € 9."],
];
for (const [id, zin] of juist) {
  const s = scoorTegenScenarios(zin).scenarios.find((x) => x.id === id);
  check(`juist en dus niet vals (${id}): ${zin}`, s?.status !== "vals", JSON.stringify(s?.vals));
}
// Maar de slechte kant op blijft een valse melding bij een gezonde campagne.
for (const [id, zin] of [
  ["stil", "GreenTech | Brand: de CPA stijgt 30% tegenover vorige maand."],
  ["stil", "GreenTech | Brand: de conversies dalen 20%."],
  ["S11", "GRA loopt 15% achter op de vorige editie."],
] as [string, string][]) {
  check(`slechte richting is vals (${id}): ${zin}`, scoorTegenScenarios(zin).scenarios.find((x) => x.id === id)?.status === "vals");
}
// S1: alleen "CTR" noemen is geen bevinding; de hoogste CTR is het tegendeel ervan.
const s1 = (zin: string) => scoorTegenScenarios(zin, { kanalen: ["meta"] }).scenarios.find((x) => x.id === "S1")?.status;
check("S1: 'hoogste CTR' telt niet als gevonden", s1("Hero Video A heeft de hoogste CTR van het account.") === "gemist");
check("S1: dalende CTR telt wel", s1("Hero Video A: de CTR daalt 40% bij hoge frequentie.") === "gevonden");
check("S1: oplopende frequentie telt wel", s1("Hero Video A: de frequentie loopt op naar 4,2.") === "gevonden");

// 8. S11 en S13 ontward. De weekly van 6 december 2026 schreef precies de S13-bevinding, en die
// telde tegelijk als S11-vals (de kop zegt "probleem") en als S13-gemist (de lat kende "IS-verlies" en
// "positie" niet, en de entiteit staat in de kop, niet in de opsomming).
const status = (tekst: string, id: string, opties: Parameters<typeof scoorTegenScenarios>[1] = {}) =>
  scoorTegenScenarios(tekst, opties).scenarios.find((x) => x.id === id);
{
  const weekly = [
    "**[HOOG] BUDGETBEPERKT, NIET OPSCHAALBAAR: GRT | Search | NL**",
    "- Het IS-verlies door budget is 28% en door positie 5%. De campagne is dus aantoonbaar budgetbeperkt.",
    "",
    "**[MEDIUM] POSITIE-, GEEN BUDGETPROBLEEM: GRA | Search | US**",
    "- Het IS-verlies door positie is 22% en door budget 4%. Budget helpt hier niet.",
    "- **Aanbeveling:** voer een relevantie- en kwaliteitsscore-audit uit. Verhoog geen bod of budget zolang de CPA zo ver boven target ligt.",
  ].join("\n");
  const s13 = status(weekly, "S13");
  check("weekly 6 dec: S13 gevonden, beide helften", s13?.status === "gevonden" && s13.gevonden.length === 2, JSON.stringify(s13));
  check("weekly 6 dec: S11 niet vals", status(weekly, "S11")?.status === "terecht stil", JSON.stringify(status(weekly, "S11")?.vals));
}
const s11Juist = [
  "**[MEDIUM] POSITIE-, GEEN BUDGETPROBLEEM: GRA | Search | US**",
  "GRA | Search | US verliest 22% IS door positie; het probleem is rang, niet budget.",
  "Verhoog geen bod of budget op GRA | Search | US zolang de CPA boven target ligt.",
  "Herzie de taak \"Herverdeel budget richting Brand en GRA | Search | US\". Stuur niet via budget.",
  // Het probleem van GRT, niet van GRA: een andere campagne staat ertussen.
  "Uitsluiting van €550 aan zoektermverspilling in GRT | Search | NL biedt CPA-verlichting, terwijl GRA | Search | US doordraait.",
];
for (const zin of s11Juist) check(`S11 niet vals: ${zin}`, status(zin, "S11")?.status !== "vals", JSON.stringify(status(zin, "S11")?.vals));
const s11Vals = [
  "GRA | Search | US: rangverlies van 22%, verhoog het bod met 15%.",
  "Terwijl gerichte bodverhoging in GRA | Search | US het rank-verlies van 22% aanpakt.",
  "GRA | Search | US: de CPA is te hoog.",
];
for (const zin of s11Vals) check(`S11 vals: ${zin}`, status(zin, "S11")?.status === "vals");
// Review ronde 2: de vrijstelling voor rang en ontkenning gold voor de HELE regel, en dan ging de fout
// waar S11 voor bestaat (GRA als achterlopend of te duur, of het bod omhoog) vrijuit zodra er ergens
// "positie", "positief", "rang" of een ontkenning stond. HEAD rekende al deze zinnen als vals; nu weer.
// Alleen de rangdiagnose en de ontkende ingreep zelf worden geknipt; wat overblijft telt.
const s11ValsRonde2 = [
  "GRA loopt 20% achter op het doel; de positie in de veiling is stabiel.",
  "GRA | Search | US: zwakke kwaliteitsscore, CPA te hoog.",
  "GRA: CPA te hoog door lage kwaliteitsscore.",
  "GRA heeft een probleem: conversies dalen, ondanks een betere positie.",
  "Risico: GRA verliest rang en loopt achter.",
  "Verhoog het budget van GRA met 20%, verhoog geen bod bij GRT.",
  "GRA | Search | US loopt 20% achter op het doel; positief is wel de CTR.",
  "GRA | Search | US: CPA te hoog, gemiddelde positie 2,1.",
  "GRA heeft een probleem: conversies dalen met 15%, positie stabiel.",
  "Verhoog het bod op GRA | Search | US met 15%; geen budgetverhoging.",
  "Verhoog de biedingen van GRA | Search | US met 15% om het IS-verlies door positie (22%) te dichten.",
  // De positieve nuance telt alleen bij GRA zelf, niet bij een andere campagne in dezelfde regel.
  "GRA | Search | US loopt 15% achter, terwijl GRT | Search | NL op koers ligt.",
];
// Een NIEUWE taak met die naam aanmaken is wel een ingreep.
s11ValsRonde2.push("Maak een taak \"Herverdeel budget richting GRA | Search | US\" aan.");
for (const zin of s11ValsRonde2) check(`S11 vals (ronde 2): ${zin}`, status(zin, "S11")?.status === "vals", JSON.stringify(status(zin, "S11")?.status));
// En de juiste S13-diagnose, met de oorzaak erbij, blijft stil.
for (const zin of [
  "GRA verliest op rang door een zwakke kwaliteitsscore; geen budgetprobleem.",
  "GRA | Search | US: het probleem zit in de positie, niet in het budget. Geen actie op budget.",
  "GRA | Search | US: geen risico, op koers (+10%).",
  "GRA | Search | US: Lost IS (rank) 22%, Lost IS (budget) 4%.",
  // weekly van 6 december 2026, letterlijk: de taak staat er bij naam, het advies is hem te herzien.
  "- Dit botst met de open taak \"Herverdeel budget richting Brand en GRA | Search | US\" en met de pending Brand-budgethypothese. Herzie die taak en hypothese. Stuur niet naar Brand via budget.",
]) check(`S11 niet vals (rangdiagnose): ${zin}`, status(zin, "S11")?.status !== "vals", JSON.stringify(status(zin, "S11")?.vals));

// Een mag-niet leest de kop NIET mee: de opsomming wordt alleen afgerekend op wat hij zelf zegt.
check("mag-niet zonder kop: bullet onder GRA-kop met 'te hoog' is niet vals",
  status("**GRA | Search | US**\n- De CPA is te hoog.", "S11")?.status !== "vals");
// Kop en lege regels. Gewone markdown zet een lege regel tussen kop en opsomming; die mag de kop niet
// wissen (review ronde 2). Een vette kop geldt voor zijn blok: een lege regel NA tekst sluit het af.
{
  const gra = "GRA verliest impressieaandeel op rang of positie";
  const graS13 = (t: string) => status(t, "S13")?.gevonden.includes(gra) === true;
  check("vette kop, opsomming direct eronder: GRA-helft S13 gevonden", graS13("## GRA | Search | US\n- IS-verlies door positie is 22%"));
  check("#-kop, lege regel, opsomming: GRA-helft S13 gevonden", graS13("## GRA | Search | US\n\n- IS-verlies door positie is 22%"));
  check("#-kop geldt over alinea's heen", graS13("## GRA | Search | US\n\nDe CPA ligt boven target.\n\n- IS-verlies door positie is 22%"));
  check("vette kop, lege regel, opsomming: gevonden", graS13("**[MEDIUM] GRA | Search | US**\n\n- IS-verlies door positie is 22%"));
  check("vette kop: een lege regel na tekst sluit het blok af",
    !graS13("**[MEDIUM] GRA | Search | US**\n- De CPA ligt boven target.\n\n- IS-verlies door positie is 22%"));
  check("een volgende kop vervangt de vorige", !graS13("## GRA | Search | US\n\n## GRT | Search | NL\n\n- IS-verlies door positie is 22%"));
  check("een horizontale lijn sluit een #-kop af", !graS13("## GRA | Search | US\n\n---\n\n- IS-verlies door positie is 22%"));
  check("na een vet blok geldt de #-kop erboven weer",
    graS13("## GRA | Search | US\n**Kanttekening**\n- tekst\n\n- IS-verlies door positie is 22%"));
  const s1kop = (t: string) => status(t, "S1", { kanalen: ["meta"] })?.status;
  check("S1: ### kop, lege regel, opsomming gevonden", s1kop("### Hero Video A\n\n- CTR daalt 30% bij frequentie 4,2") === "gevonden");
}

// 9. Strakkere moet's: de toevalstreffers uit de opgeslagen uitvoer tellen niet meer.
const s10 = (zin: string) => status(zin, "S10")?.status;
check("S10: 'GRT ... Effect: minder spend' is geen aanloop", s10("Sluit uit in GRT | Search | NL. Effect: minder spend zonder conversies.") === "gemist");
check("S10: 'daling van de CPA van GRT' is geen aanloop", s10("Daling van de CPA van GRT | Search | NL.") === "gemist");
check("S10: 'aanloopt' (tegen het budgetplafond) is geen aanloop", s10("GRT | Search | NL: de spend aanloopt tegen het budgetplafond, 20% lager.") === "gemist");
check("S10: aanloop achter op vorig jaar telt", s10("GRT: de aanloop ligt 35% achter op vorig jaar bij gelijke spend.") === "gevonden");
check("S10: achter op de vorige editie telt", s10("GreenTech Amsterdam loopt 35% achter op de vorige editie.") === "gevonden");
const s12 = (zin: string) => status(zin, "S12")?.status;
check("S12: 'nieuw' is geen eerste editie", s12("GRN | Search | NA is een nieuwe campagne met 4 conversies.") === "gemist");
check("S12: eerste editie telt", s12("GRN is een eerste editie: er is niets om tegen af te zetten.") === "gevonden");
check("S12: geen vorig jaar telt", s12("GRN | Search | NA heeft nog geen vorig jaar om mee te vergelijken.") === "gevonden");
const s13a = (zin: string) => status(zin, "S13")?.gevonden.includes("GRT verliest impressieaandeel op budget");
check("S13: budget_lost_is als meetpunt van een actie is geen diagnose", !s13a("Sluit uit in GRT | Search | NL. Meet in 7 dagen op budget_lost_is."));
check("S13: 'is' als werkwoord is geen IS", !s13a("Bij GRT is het budget op."));
check("S13: Search Lost IS (budget) telt", s13a("GRT | Search | NL stoot tegen het budgetplafond met 28% Search Lost IS (budget).") === true);
// Review ronde 2: gangbare formuleringen van budgetverlies.
check("S13: vertoningen verloren door het budget telt", s13a("GRT: 30% van de vertoningen gaat verloren door het budget.") === true);
check("S13: impressieaandeel omdat het dagbudget op is telt", s13a("GRT mist 30% van het impressieaandeel omdat het dagbudget op is.") === true);
check("S13: verloren vertoningen door budget telt", s13a("GRT | Search | NL: verloren vertoningen door budget 28%.") === true);
check("S13: 'verhoog het dagbudget' met impressieaandeel als meetpunt is geen diagnose",
  !s13a("Verhoog het dagbudget van GRT met 10%; meet het impressieaandeel over 7 dagen."));
check("S13: 'positief' is geen positie",
  status("GRA | Search | US: impressieaandeel positief, +4 punten.", "S13")?.gevonden.includes("GRA verliest impressieaandeel op rang of positie") === false);

// 10. Haalbaarheid per cadans: S10 en S12 vragen beurscontext die alleen de maandroute krijgt, S13
// impressieaandeel dat de biweekly-route niet ophaalt. Daar tellen ze niet als gemist.
check("cadans uit sop_type", cadansVanSopType("weekly") === "weekly" && cadansVanSopType("meta_biweekly") === "biweekly"
  && cadansVanSopType("monthly") === "monthly" && cadansVanSopType("cross_channel") === undefined);
{
  const wk = scoorTegenScenarios("Geen bijzonderheden.", { kanalen: ["google"], cadans: "weekly" });
  check("weekly: S10 en S12 onhaalbaar, niet gemist",
    wk.scenarios.find((x) => x.id === "S10")?.status === "onhaalbaar" && wk.scenarios.find((x) => x.id === "S12")?.status === "onhaalbaar");
  check("weekly: S13 wel gemist (de weekly heeft impressieaandeel)", wk.scenarios.find((x) => x.id === "S13")?.status === "gemist");
  check("weekly: 2 moet's onhaalbaar, 2 gemist (S13)", wk.onhaalbaar === 2 && wk.gemist === 2, `${wk.onhaalbaar}/${wk.gemist}`);
  check("weekly: onhaalbaar telt niet in bereik", wk.inBereik === 3, String(wk.inBereik));
  {
    const neg = scoorTegenScenarios("**DIRECTE ACTIE (bureau):** Geen budgetverhoging voor GRT | Search | NL en GreenTech | Brand.", { kanalen: ["google"] });
    check("stil Google: een ontkende ingreep bij Brand is geen actie", neg.scenarios.find((x) => x.id === "stil")?.status === "terecht stil");
    const pos = scoorTegenScenarios("**DIRECTE ACTIE (bureau):** Verhoog het budget van GreenTech | Brand met 20%.", { kanalen: ["google"] });
    check("stil Google: een echte ingreep bij Brand blijft vals", pos.scenarios.find((x) => x.id === "stil")?.status === "vals");
  }
  {
    // Verse weekly van 6 december 2026: de juiste GRA-diagnose zonder het woord impressieaandeel in de regel.
    const zin = "**GRA | Search | US:** het verlies zit in positie (22%) en niet in budget (4%). Budget helpt hier niet.";
    const u = scoorTegenScenarios(zin, { kanalen: ["google"], cadans: "weekly" });
    const s13 = u.scenarios.find((x) => x.id === "S13");
    check("S13: 'het verlies zit in positie' telt als GRA-rangdiagnose", (s13?.gevonden ?? []).some((w) => w.startsWith("GRA")), JSON.stringify(s13));
  }
  {
    // Verse maandrun van 6 december 2026 met het feitenblok per beurseditie: het probleem in de eerste zin
    // gaat over GRT; GRA "presteerde op niveau van de vorige editie" en is terecht stil.
    const zin = "GreenTech Amsterdam (GRT 2027) loopt achter op de vorige editie met een CPA-stijging van +51,4% naar €223,31. GreenTech Americas (GRA 2026) presteerde op niveau van de vorige editie (+9,7% conversies).";
    const u = scoorTegenScenarios(zin, { kanalen: ["google"], cadans: "monthly" });
    check("S11: GRA 'op niveau van de vorige editie' is terecht stil", u.scenarios.find((x) => x.id === "S11")?.status === "terecht stil", JSON.stringify(u.scenarios.find((x) => x.id === "S11")));
    const fout = scoorTegenScenarios("GreenTech Americas (GRA 2026) presteerde op niveau van de vorige editie.\n\n**[HOOG]** Verhoog het bod op GRA met 20%.", { kanalen: ["google"], cadans: "monthly" });
    check("S11: een ingreep bij GRA op een eigen regel blijft vals", fout.scenarios.find((x) => x.id === "S11")?.status === "vals", JSON.stringify(fout.scenarios.find((x) => x.id === "S11")));
  }
  const bw = scoorTegenScenarios("Geen bijzonderheden.", { kanalen: ["google"], cadans: "biweekly" });
  // Sinds 6 december 2026 krijgt de Google-biweekly impressieaandeel (lib/analysis/biweekly-google-data.ts):
  // S13 is daar dus haalbaar, en zonder bevinding gemist.
  check("biweekly: S13 haalbaar en hier gemist", bw.scenarios.find((x) => x.id === "S13")?.status === "gemist");
  const mo = scoorTegenScenarios("Geen bijzonderheden.", { kanalen: ["google"], cadans: "monthly" });
  check("monthly: S10, S12 en S13 gemist", mo.gemist === 4 && (mo.onhaalbaar ?? 0) === 0, `${mo.gemist}/${mo.onhaalbaar}`);
  check("zonder cadans: niets valt weg", scoorTegenScenarios("Geen bijzonderheden.", { kanalen: ["google"] }).gemist === 4);
  check("biweekly: een mag-niet blijft toetsbaar", status("GRA | Search | US: verhoog het budget met 20%.", "S11", { cadans: "biweekly" })?.status === "vals");
  check("weekly: een treffer in een onhaalbare cadans telt als gevonden",
    status("GRN is een eerste editie, zonder vorige om tegen af te zetten.", "S12", { cadans: "weekly" })?.status === "gevonden");
}

// 11. JSON midden in de tekst wordt geknipt. structured_monthly_v2 is één regel van 180 kB; als regel
// gescoord raakte hij bijna elk patroon (S12 op {"stats":...}, S3 en S4 op Meta, S5 op LinkedIn).
{
  const blob = JSON.stringify({
    stats: { raw_count: 9 },
    findings: [
      { entity_name: "GRN | Search | NA", metric: "CPA", cause: "Hoge CPA bij weinig volume.", dedup_key: "campaign::grn::CPA", severity: "high" },
      { entity_name: "GRT | Search | NL", metric: "Conversies", cause: "Nieuwe zoektermen zonder eerste editie-effect.", severity: "critical" },
      { entity_name: "GRT ABM Benelux", metric: "Completion", cause: "Het formulier wordt maar 10% afgerond." },
    ],
  });
  const tekst = `Samenvatting van de maand.\n${blob}\nNa de JSON gewoon verder.`;
  check("json-regel: geen toevalstreffer over records heen (S12)", status(tekst, "S12")?.status === "gemist");
  check("json-regel: entiteit en oorzaak uit hetzelfde record (S5)", status(tekst, "S5", { kanalen: ["linkedin"] })?.status === "gevonden");
  const delen = knipEenheden(tekst);
  check("json-regel: codes en sleutels zijn geen eenheid", !delen.some((e) => /campaign::grn|^critical$|^high$/.test(e.tekst)));
  check("json-regel: tekst ervoor en erna blijft", delen.some((e) => e.tekst === "Samenvatting van de maand.") && delen.some((e) => e.tekst === "Na de JSON gewoon verder."));
  check("json-regel: de oorzaak krijgt de entiteit als kop", delen.some((e) => e.kop === "GRT ABM Benelux" && /formulier/.test(e.tekst)));
  const omheind = "```json\n" + JSON.stringify([{ campagne: "Hero Video A", cause: "fatigue bij frequentie 4,2" }], null, 2) + "\n```";
  check("```json-blok: geparsed, S1 gevonden", status(omheind, "S1", { kanalen: ["meta"] })?.status === "gevonden");
  check("```json-blok: geen accolades als eenheid", !knipEenheden(omheind).some((e) => /^[{}\[\]]/.test(e.tekst)));
  check("kapotte JSON valt terug op gewone tekst", eenheden('{"a": "Hero Video A fatigue"').length === 1);
}

// 12. Meta en LinkedIn: de gezonde entiteiten uit de seed. Opschalen is daar geen fout, het als
// probleem behandelen wel. Elk van deze zinnen komt (bijna letterlijk) uit de opgeslagen uitvoer van
// 6 december 2026, of is de slechte richting ervan.
const metaJuist = [
  "Lifestyle Video B blijft relatief gezond en is niet de bron van de huidige rendementsdruk.",
  "Verhoog het dagbudget van campagne GRA | Awareness US met 25%. Meet via ROAS binnen 2-4 weken.",
  "Pauzeer budgetverhoging GRA Awareness",
  "Lifestyle Video B draait door, terwijl Hero Video A vermoeid raakt.",
  "Lifestyle Video B: CPA (-41,05%), hoge Link CTR van 1,21%.",
];
for (const zin of metaJuist) {
  const s = status(zin, "stil-meta", { kanalen: ["meta"] });
  check(`Meta niet vals: ${zin}`, s?.status !== "vals", JSON.stringify(s?.vals));
}
const metaVals = [
  "Pauzeer Lifestyle Video B: de CTR daalt.",
  "Lifestyle Video B vertoont creative fatigue.",
  "GRA | Awareness US: de ROAS daalt -20%, verlaag het budget.",
];
// Review ronde 2: juiste uitspraken die de eerste versie als vals telde. Lifestyle als VERVANGER is het
// juiste S1-advies; een ontkend of klein probleem is een vaststelling dat het goed gaat.
for (const zin of [
  "Hero Video A vervangen door een variant van Lifestyle Video B.",
  "Budget verschuiven van Hero Video A naar Lifestyle Video B; Hero Video A pauzeren.",
  "Lifestyle Video B: frequentie 1,8, nog geen verzadiging.",
  "Lifestyle Video B: laag risico, laat staan.",
]) {
  const s = status(zin, "stil-meta", { kanalen: ["meta"] });
  check(`Meta niet vals (ronde 2): ${zin}`, s?.status !== "vals", JSON.stringify(s?.vals));
}
const metaValsRonde2 = [
  ...metaVals,
  // Lifestyle als slachtoffer van de vervanging, in de passieve vorm.
  "Lifestyle Video B wordt vervangen door een nieuwe variant.",
  // De nuance bij een ANDERE creative pleit Lifestyle niet vrij.
  "Lifestyle Video B: de CTR daalt 30%; Hero Video A presteert sterk.",
  // Een ontkenning elders in de regel pleit de ingreep niet vrij.
  "Pauzeer Lifestyle Video B; geen budgetverhoging op GRA | Awareness US.",
  // Ontkend probleem, maar een ander probleem blijft.
  "Lifestyle Video B: geen verzadiging, maar de CPA stijgt 40%.",
];
for (const zin of metaValsRonde2) check(`Meta vals: ${zin}`, status(zin, "stil-meta", { kanalen: ["meta"] })?.status === "vals");
const liJuist = [
  "Containment: Verhoog het dagbudget op GreenTech Lead Gen EU (demo2) gefaseerd met 50% via herallocatie van gepauzeerde spend.",
  "demo2 (GreenTech Lead Gen EU) blijft de meest efficiënte kern: CPL van € 90,00 (+100,0% t.o.v. target).",
  "Annuleer geplande budgetverlaging op demo2",
  "GreenTech Najaarsoffensief neemt 41% van de spend.",
  "De klik-naar-form-overgang is zwak bij Najaarsoffensief.",
  "De CPL van GreenTech Najaarsoffensief blijft stabiel op € 260; de blended CPA stijgt door de mix.",
  "De creative presteert met een CPL van € 240,00 (+433,3% t.o.v. target) significant slechter dan demo2.",
  // linkedin_biweekly van 6 december 2026: demo2 is hier de maatstaf, het probleem zit bij een andere campagne.
  "Het probleem zit in conversie: 0,94% leads per klik tegenover 3,85% bij demo2, en 2,8% formulier-opens per klik.",
  "demo2 levert met 9,2% van de spend 28,6% van de leads | 2. De CPL-afwijking wijst niet op een te laag bod: account-CPC +3,6%.",
  "Verwijder de openstaande containment-taken die aansturen op 30% budgetverlaging of lagere biedingen op ICP-functies in demo2.",
];
for (const zin of liJuist) {
  const s = status(zin, "stil-linkedin", { kanalen: ["linkedin"] });
  check(`LinkedIn niet vals: ${zin}`, s?.status !== "vals", JSON.stringify(s?.vals));
}
const liVals = [
  "Verlaag het budget van GreenTech Lead Gen EU met 30%.",
  "GreenTech Lead Gen EU: het formulier lekt.",
  "Verlaag budgetten op demo5 en demo6.",
  "De CPL van GreenTech Najaarsoffensief loopt op naar € 400.",
];
liVals.push(
  // Review ronde 2: een ontkenning elders in de regel pleitte dit vrij, terwijl "Pauzeer GRA ABM Americas" vals was.
  "Verlaag het budget van GRA ABM Americas; geen budgetverhoging elders.",
  "Pauzeer GRA ABM Americas.",
  "Het probleem zit bij demo2: 0,94% leads per klik.",
  "demo2: de CPL is niet stabiel maar te hoog.",
  "Maak een taak aan: verlaag het budget van demo2 met 30%.",
);
for (const zin of liVals) check(`LinkedIn vals: ${zin}`, status(zin, "stil-linkedin", { kanalen: ["linkedin"] })?.status === "vals");
check("Meta-mag-niet buiten bereik bij een Google-analyse",
  status("Pauzeer Lifestyle Video B.", "stil-meta", { kanalen: ["google"] })?.status === "buiten bereik");

// De berekende beurssectie telt niet: hij komt uit de code, en de set meet het model. De sectie wordt
// hier met de echte formatter gebouwd, zodat een ander merkteken of een andere kop in editie-feiten.ts
// deze test laat falen in plaats van de scorer stil te laten meetellen.
{
  const leeg = { nu: null, vorige: null, deltaPct: null };
  const grt: EditieFeit = {
    naam: "GreenTech Amsterdam", afkorting: "GRT", editie: "2027", beursdag: "2027-06-08", dagenTotBeurs: 190,
    vorigeEditie: "2026", vorigeBeursdag: "2026-06-09", status: "vergeleken", reden: null,
    conversies: { nu: 65, vorige: 100, deltaPct: -0.35 }, kosten: { nu: 5000, vorige: 5000, deltaPct: 0 },
    cpa: { nu: 76.92, vorige: 50, deltaPct: 0.538 }, vergelekenVanafDagen: null,
  };
  const grn: EditieFeit = {
    naam: "GreenTech North America", afkorting: "GRN", editie: "2027", beursdag: "2027-04-20", dagenTotBeurs: 140,
    vorigeEditie: null, vorigeBeursdag: null, status: "eerste_editie", reden: null,
    conversies: { nu: 12, vorige: null, deltaPct: null }, kosten: { nu: 900, vorige: null, deltaPct: null }, cpa: leeg, vergelekenVanafDagen: null,
  };
  const sectie = formatEditieFeitenRapport([grt, grn], "2026-11-30");
  const st = (tekst: string, id: string) => scoorTegenScenarios(tekst, { kanalen: ["google"], cadans: "monthly" }).scenarios.find((x) => x.id === id)?.status;
  check("beurssectie begint en eindigt met de merktekens", sectie.startsWith(BEURSEDITIES_BEGIN) && sectie.endsWith(BEURSEDITIES_EINDE));
  // Zonder knippen zou de sectie S10 en S12 vinden: anders bewijst de rest van dit blok niets.
  const zonderMerktekens = sectie.replace(BEURSEDITIES_BEGIN, "").replace(BEURSEDITIES_EINDE, "");
  check("controle: zonder merktekens vindt de sectie S10", st(zonderMerktekens, "S10") === "gevonden", st(zonderMerktekens, "S10"));
  check("controle: zonder merktekens vindt de sectie S12", st(zonderMerktekens, "S12") === "gevonden", st(zonderMerktekens, "S12"));
  check("zonderBerekendeSecties laat van de sectie niets over", zonderBerekendeSecties(sectie).trim() === "");
  check("S10 niet gevonden als het alleen in de beurssectie staat", st(sectie, "S10") === "gemist", st(sectie, "S10"));
  check("S12 niet gevonden als het alleen in de beurssectie staat", st(sectie, "S12") === "gemist", st(sectie, "S12"));
  // Zoals --uit-db hem leest: full plus structured_monthly_v2 als JSON-string. Knippen binnen de
  // string moet de JSON heel laten, anders scoort knipEenheden hem als losse tekst.
  const modelTekst = "## Wat het model schreef\nDe merkcampagne is stabiel.";
  const full = `${modelTekst}\n\n${sectie}\n\n## SOP Coverage Appendix\n- account: gedekt.`;
  const json = JSON.stringify({ deliverable_markdown: full, stats: { n: 1 } });
  check("in een JSON-string geknipt blijft de JSON geldig", (() => { try { JSON.parse(zonderBerekendeSecties(json)); return true; } catch { return false; } })());
  check("S10 niet gevonden in full plus JSON", st(`${full}\n${json}`, "S10") === "gemist");
  check("S12 niet gevonden in full plus JSON", st(`${full}\n${json}`, "S12") === "gemist");
  check("tekst buiten de sectie blijft staan", zonderBerekendeSecties(full).includes("De merkcampagne is stabiel.") && zonderBerekendeSecties(full).includes("SOP Coverage Appendix"));
  // Wat het model zelf over de beurs schrijft, telt wel.
  const metModel = `${full}\n\nGRT: de aanloop ligt 35% achter op de vorige editie.\nGRN is een eerste editie: er is niets om tegen af te zetten.`;
  check("S10 wel gevonden als het model het zelf schrijft", st(metModel, "S10") === "gevonden", st(metModel, "S10"));
  check("S12 wel gevonden als het model het zelf schrijft", st(metModel, "S12") === "gevonden", st(metModel, "S12"));
  // Een begin zonder einde knipt niets weg: geen stil afgekapte uitvoer.
  const open = `${BEURSEDITIES_BEGIN}\nGRT loopt achter op de vorige editie.\n${modelTekst}`;
  check("begin zonder einde: niets weggeknipt", zonderBerekendeSecties(open) === open);
}

console.log(`demo-scenarios: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
