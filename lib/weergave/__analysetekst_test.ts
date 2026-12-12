// De opmaaklaag voor analysetekst (visuele ronde 11 december 2026, spoor A).
// De voorbeelden zijn letterlijk overgenomen uit de schermafdrukken van die ronde.

import {
  analyseLabel,
  bevatOnbekendGetal,
  clusterLabel,
  ernstLabel,
  faseLabel,
  LABEL_VOORLOOP,
  nlDecimalen,
  ontdubbel,
  plaatshouders,
  schoneTekst,
  schoneTitel,
  signaalLabel,
  statusLabel,
  toonAnalyseTekst,
  toonAnalyseTitel,
  toonDatum,
  verwachteImpactZin,
  iceGetal,
  draadLabel,
  ernstRang,
  analyseThema,
} from "./analysetekst";
import { IssueClusterEnum } from "@/lib/schema/analysis-schema";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kapAfOpWoord, TAAKTITEL_MAX } from "@/lib/util/tekst";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}
function gelijk(name: string, kreeg: string, verwacht: string) {
  check(name, kreeg === verwacht, `kreeg ${JSON.stringify(kreeg)}, verwacht ${JSON.stringify(verwacht)}`);
}

console.log("A1: labels uit titels");
gelijk("[Stap 1][cluster] weg", toonAnalyseTitel("[Stap 1][tracking_cvr_drop] Heel account: ROAS"), "Heel account: ROAS");
gelijk("[Stap 1] met snake_case-metriek", toonAnalyseTitel("[Stap 1] demo-greentech (Meta Ads): data_integrity"), "demo-greentech (Meta Ads): datakwaliteit");
gelijk("Account: data_integrity", toonAnalyseTitel("[Stap 1] Account: data_integrity"), "Account: datakwaliteit");
gelijk("data_integrity: geen waarde", toonAnalyseTitel("data_integrity: geen waarde"), "Datakwaliteit");
{
  const t = schoneTitel("[niet herleidbaar] [Stap 2] Campagne X: CPA +40% t.o.v. doel");
  check("[niet herleidbaar] wordt een vlag", t.nietHerleidbaar && t.tekst === "Campagne X: CPA +40% t.o.v. doel", JSON.stringify(t));
}
check("gewone titel blijft", toonAnalyseTitel("Budget verschuiven naar Brand") === "Budget verschuiven naar Brand");
check("LABEL_VOORLOOP is dezelfde regex als chat las", "[Stap 7][search_budget_cap] X".replace(LABEL_VOORLOOP, "") === "X");

console.log("\nA2: Engelse decimalen");
gelijk("ROAS: 0.13 (was 3.11)", nlDecimalen("ROAS: 0.13 (was 3.11)"), "ROAS: 0,13 (was 3,11)");
gelijk("17.4555 wordt 17,46", nlDecimalen("accountgemiddelde 17.4555"), "accountgemiddelde 17,46");
gelijk("70.8", nlDecimalen("CPA 70.8"), "CPA 70,8");
gelijk("2.09x wordt 2,09×", nlDecimalen("ROAS 2.09x"), "ROAS 2,09×");
gelijk("percentage", nlDecimalen("+12.4%"), "+12,4%");
gelijk("0.135 is geen duizendtal", nlDecimalen("CTR 0.135"), "CTR 0,14");
gelijk("1234.567 is geen duizendtal", nlDecimalen("kosten 1234.567"), "kosten 1.234,57");
gelijk("einde van een zin", nlDecimalen("was 3.11."), "was 3,11.");

console.log("\nA2: wat NIET mag veranderen");
for (const t of ["1.370", "€ 243.493", "2,52×", "+37%", "1.370.000", "op 04.09.2026", "versie 16.1.2", "https://example.com/a/1.25/b", "www.site.nl/p?x=0.13", "2026-09-04", "3x per week", "CPA € 45,80"]) {
  gelijk(`blijft: ${t}`, nlDecimalen(t), t);
}

console.log("\nA3/A4/A5: interne staarten en zinsbouw");
gelijk(
  "Cluster en Oorzaak niet gespecificeerd",
  toonAnalyseTekst("Heel account — ROAS: 0.13 (was 3.11). Cluster: tracking_cvr_drop. Oorzaak: Oorzaak niet gespecificeerd"),
  "Heel account — ROAS: 0,13 (was 3,11). Thema: Meting en conversieratio.",
);
gelijk(
  "Cluster weg waar het onderdeel het thema als chip toont",
  toonAnalyseTekst("Heel account — ROAS: 0.13. Cluster: tracking_cvr_drop. Oorzaak: niet gespecificeerd", { thema: "weg" }),
  "Heel account — ROAS: 0,13.",
);
gelijk("uncategorized geeft geen thema", toonAnalyseTekst("CPA 45. Cluster: uncategorized."), "CPA 45.");
gelijk(
  "Thread en Phase",
  schoneTekst("Pauzeer de zoekterm. Thread: step_action_thread_cluster_search_term_waste:::creative::creative::dw_merk_x_...:::. Phase: immediate."),
  "Pauzeer de zoekterm.",
);
gelijk("Thread zonder Phase", schoneTekst("Doe dit. Thread: geen"), "Doe dit.");
gelijk("n.v.t..", schoneTekst("Conversiemeting: n.v.t.."), "Conversiemeting: n.v.t.");
gelijk("ellips blijft", schoneTekst("en zo verder..."), "en zo verder...");
gelijk("binnen Deze week", schoneTekst("Effect binnen Deze week."), "Effect binnen deze week.");
gelijk("kleine letter na een punt", schoneTekst("Eerst meten. daarna schalen."), "Eerst meten. Daarna schalen.");
gelijk("geen hoofdletter na t.o.v.", schoneTekst("CPA +10% t.o.v. vorige maand"), "CPA +10% t.o.v. vorige maand");
gelijk("geen hoofdletter na bijv.", schoneTekst("een kanaal, bijv. meta"), "een kanaal, bijv. meta");
gelijk("(was null) weg", schoneTekst("CPA: 45 (was null)."), "CPA: 45.");
gelijk("campagnenaam met underscores blijft", toonAnalyseTekst("Campagne nl_search_brand kost veel"), "Campagne nl_search_brand kost veel");
gelijk("Google Ads blijft met hoofdletter", schoneTekst("binnen Google Ads"), "binnen Google Ads");

console.log("\nA5: de sjabloonzin van Doelen");
gelijk("binnen Deze week", verwachteImpactZin("conversions", "Deze week"), "Verwachte impact op conversies binnen deze week.");
gelijk("zonder meetpunt geen 'op'", verwachteImpactZin("", "7 dagen"), "Verwachte impact binnen 7 dagen.");
gelijk("zonder termijn geen 'binnen'", verwachteImpactZin("cost", null), "Verwachte impact op kosten.");
gelijk("Q1 blijft", verwachteImpactZin(null, "Q1"), "Verwachte impact binnen Q1.");

console.log("\nA6: afkappen");
{
  // Een titel die de maandroute op precies 80 tekens afkapte (labels meegeteld).
  const ruw = "[Stap 3][search_term_waste] Zoektermen jan-dec 2025: Searc".padEnd(80, "x");
  const echt = "[Stap 3][search_term_waste] Heel account sinds januari 2025, zoekterm verspilling Searc";
  const t80 = echt.slice(0, 80);
  check("testtitel is 80 tekens", t80.length === 80);
  const s = schoneTitel(t80);
  check("pijplijnafkap krijgt …", s.tekst.endsWith("…") && s.afgekapt, JSON.stringify(s));
  check("half woord valt weg", !/Searc…$/.test(s.tekst) && !/\bSear…$/.test(s.tekst), s.tekst);
  check("een titel van 80 met punt is heel", !schoneTitel(`${"a".repeat(79)}.`).afgekapt);
  check("titel korter dan 80 blijft heel", !schoneTitel(ruw.slice(0, 70)).afgekapt);
  const m = schoneTitel("Validatie: Valideer tracking en conversiemeting voor Heel account voordat biedingen", { max: 40 });
  check("afkappen op woordgrens met …", m.tekst.endsWith("…") && !/\s…$/.test(m.tekst) && m.tekst.length <= 41, m.tekst);
  check("geen half woord bij max", m.tekst === "Validatie: Valideer tracking en…", m.tekst);
}

console.log("\nA7: plaatshouders");
{
  const p = plaatshouders("stellen we vóór budgetverhoging van [percentage niet uit data] vast");
  gelijk("percentage", p.tekst, "stellen we vóór budgetverhoging van (percentage onbekend) vast");
  check("vlag", p.bevatOnbekendGetal);
  gelijk("bedrag", toonAnalyseTekst("Directe besparing van [bedrag niet uit data] per week"), "Directe besparing van (bedrag onbekend) per week");
  check("aantal", toonAnalyseTekst("[aantal niet uit data] conversies").includes("(aantal onbekend)"));
  check("bevatOnbekendGetal over meerdere teksten", bevatOnbekendGetal("a", null, "x [bedrag niet uit data]") && !bevatOnbekendGetal("a", "b"));
}

console.log("\nA8/A9: labels");
gelijk("critical", ernstLabel("critical"), "Kritiek");
gelijk("HIGH", ernstLabel("HIGH"), "Hoog");
gelijk("hoog", ernstLabel("hoog"), "Hoog");
gelijk("pending", statusLabel("pending"), "Open");
gelijk("accepted", statusLabel("accepted"), "Aangenomen");
gelijk("containment", faseLabel("containment"), "Inperken");
gelijk("immediate", faseLabel("immediate"), "Direct");
gelijk("onbekende status nooit snake_case", statusLabel("on_hold"), "On hold");

console.log("\nA4: thread-id als cluster");
gelijk("thread-id", String(draadLabel("step_action_thread_cluster_search_term_waste:::creative::creative::dw_merk_x_x:::")), "Verspilling in zoektermen");
check("onbekende thread verdwijnt", draadLabel("step_action_thread_x:::y") === null);
check("geen", draadLabel("geen") === null);

console.log("\nA10: signaal- en analysenamen");
gelijk("cross_zaai_oogst", signaalLabel("cross_zaai_oogst"), "Zaaien en oogsten (social naar merkzoekverkeer)");
gelijk("kpi_cpa_decompositie_cross", signaalLabel("kpi_cpa_decompositie_cross"), "Opbouw van de kosten per conversie, over kanalen");
gelijk("google_dayparting", signaalLabel("google_dayparting"), "Prestatie per uur");
check("onbekend signaal zonder underscore", !signaalLabel("kpi_beloofte_kloof_cross").includes("_"), signaalLabel("kpi_beloofte_kloof_cross"));
gelijk("meta_biweekly", analyseLabel("meta_biweekly"), "Meta, tweewekelijkse analyse");
gelijk("biweekly", analyseLabel("biweekly"), "Google Ads, tweewekelijkse analyse");
gelijk("cross_channel", analyseLabel("cross_channel"), "Kanaaloverstijgende analyse");
gelijk("microsoft_monthly", analyseLabel("microsoft_monthly"), "Microsoft Ads, maandanalyse");
check("onbekende analyse zonder underscore", !analyseLabel("iets_nieuws").includes("_"));
for (const c of IssueClusterEnum.options) {
  const l = clusterLabel(c);
  if (l.includes("_") || l === c) check(`cluster ${c} heeft een label`, false, l);
}
check("alle clusters hebben een Nederlands label", IssueClusterEnum.options.every((c) => !clusterLabel(c).includes("_")));

console.log("\nReview visueel #1: het thema blijft, en ontdubbelen voegt alleen echt gelijke items samen");
{
  const s1 = schoneTitel("[Stap 1][tracking_cvr_drop] Heel account: ROAS");
  gelijk("schoneTitel geeft het cluster terug", String(s1.cluster), "tracking_cvr_drop");
  check("zonder cluster: null", schoneTitel("[Stap 1] Account: CPA").cluster === null && schoneTitel("Budget verschuiven").cluster === null);
  gelijk("analyseThema uit de titel", String(analyseThema("[Stap 6][search_budget_cap] Heel account: ROAS")), "Budgetlimiet in zoeken");
  gelijk("analyseThema uit de beschrijving", String(analyseThema("Heel account: ROAS", "ROAS 0.13. Cluster: tracking_cvr_drop. Oorzaak: x")), "Meting en conversieratio");
  check("analyseThema zonder cluster of met uncategorized: null", analyseThema("Heel account: ROAS", "ROAS 0.13") === null && analyseThema("[Stap 1][uncategorized] X") === null);

  // Het tegenvoorbeeld uit de review: dezelfde kale titel, twee diagnoses.
  const twee = [
    { title: "[Stap 1][tracking_cvr_drop] Heel account: ROAS", description: "Heel account — ROAS: 0.13 (was 3.11). Cluster: tracking_cvr_drop.", severity: "critical" },
    { title: "[Stap 6][search_budget_cap] Heel account: ROAS", description: "Heel account — ROAS: 2.4. Cluster: search_budget_cap. Oorzaak: budget", severity: "high" },
  ];
  check("twee clusters met dezelfde kale titel blijven twee", ontdubbel(twee, (x) => x.title, (x) => x.severity, { beschrijving: (x) => x.description }).length === 2);
  check("ook zonder beschrijving: het cluster uit de titel telt", ontdubbel(twee, (x) => x.title, (x) => x.severity).length === 2);
  const zelfde = [
    { title: "[Stap 1][tracking_cvr_drop] Heel account: ROAS", description: "ROAS 0.13. Cluster: tracking_cvr_drop.", severity: "high" },
    { title: "[Stap 2][tracking_cvr_drop] Heel account: ROAS", description: "ROAS 0.13 (stap 2). Cluster: tracking_cvr_drop.", severity: "critical" },
  ];
  const z = ontdubbel(zelfde, (x) => x.title, (x) => x.severity, { beschrijving: (x) => x.description });
  check("zelfde titel en thema worden één (de zwaarste)", z.length === 1 && z[0].severity === "critical", JSON.stringify(z));
  const zonderThema = [
    { title: "Account: CPA", description: "CPA 45 tegen doel 30", severity: "high" },
    { title: "Account: CPA", description: "CPA daalt op mobiel", severity: "high" },
    { title: "Account: CPA", description: "CPA 45 tegen doel 30", severity: "medium" },
  ];
  check("zonder thema: andere beschrijving blijft, gelijke wordt één", ontdubbel(zonderThema, (x) => x.title, (x) => x.severity, { beschrijving: (x) => x.description }).length === 2);
  const vertaald = [
    { title: "[Stap 1][tracking_cvr_drop] Heel account: ROAS", description: "a", severity: "high" },
    { title: "[Stap 6][search_budget_cap] Heel account: ROAS", description: "b", severity: "high" },
  ];
  check("ruweTitel: een vertaalde titel houdt het thema", ontdubbel(vertaald, () => "Rendement daalt", (x) => x.severity, { ruweTitel: (x) => x.title }).length === 2);
}

console.log("\nReview visueel #5: alleen een pijplijntitel wordt als afgekapt gelezen");
{
  const vrij = "Conversies op de merkcampagnes en de generieke zoekcampagnes daalden 40% sinds sept";
  const tachtig = vrij.padEnd(80, "x").slice(0, 80);
  check("testtitel is 80 tekens", tachtig.length === 80);
  const v = schoneTitel(tachtig);
  check("vrije tekst van 80 tekens blijft heel", !v.afgekapt && !v.tekst.endsWith("…"), JSON.stringify(v));
}

console.log("\nRonde op een echte klant (11 december 2026): een taaktitel van de maandroute is ook afgekapt");
{
  // Zoals hij in de database staat: `${strategyLabel}: ${actie}`.slice(0, 80).
  const opgeslagen = "Validatie: Valideer tracking en conversiemeting voor Heel account voordat bied- of budgetwijzigingen live gaan".slice(0, 80);
  check("testtitel is 80 tekens en eindigt midden in een woord", opgeslagen.length === 80 && opgeslagen.trimEnd().endsWith("bied-"));
  const t = schoneTitel(opgeslagen);
  check("de taaktitel krijgt … op een woordgrens", t.afgekapt && t.tekst.endsWith("voordat…") && !t.tekst.includes("bied-"), t.tekst);
  const herstel = schoneTitel("Recovery: Voeg negatieve zoekwoorden toe op exact/modifier-niveau voor irrelevante termen".slice(0, 80));
  check("ook Recovery", herstel.afgekapt && !/irrelevan…$/.test(herstel.tekst) && herstel.tekst.endsWith("…"), herstel.tekst);
}
{
  // En bij het maken: de maandroute kapt op een woordgrens.
  const bron = readFileSync(join(process.cwd(), "lib/analysis/monthly-structured.ts"), "utf8");
  check("de maandroute kapt de taaktitel op een woordgrens (kapAfOpWoord), niet met .slice(0, 80)",
    /const title = kapAfOpWoord\(`\$\{strategyLabel\(/.test(bron) && !/const title = `\$\{strategyLabel[^\n]*\.slice\(0, 80\)/.test(bron));
  check("kapAfOpWoord: op een woordgrens met …", kapAfOpWoord("Valideer tracking voordat bied- of budgetwijzigingen live gaan", 30) === "Valideer tracking voordat…");
}

console.log("\nReview visueel #6: namen blijven zoals ze zijn");
gelijk("snake_case-naam na een punt", schoneTekst("Kosten stegen. pmax_shopping_nl verloor 20%."), "Kosten stegen. pmax_shopping_nl verloor 20%.");
gelijk("iPad na een punt", schoneTekst("Mobiel daalt. iPad ook."), "Mobiel daalt. iPad ook.");
gelijk("in De Bijenkorf", schoneTekst("Zichtbaar in De Bijenkorf."), "Zichtbaar in De Bijenkorf.");
gelijk("voor Het Parool", schoneTekst("Een advertentie voor Het Parool."), "Een advertentie voor Het Parool.");
gelijk("in Komende maand", schoneTekst("Meten in Komende maand."), "Meten in komende maand.");
gelijk("binnen De komende week", schoneTekst("Effect binnen De komende week."), "Effect binnen de komende week.");
gelijk("binnen Dit kwartaal", schoneTekst("Effect binnen Dit kwartaal."), "Effect binnen dit kwartaal.");
gelijk("gewoon woord na punt krijgt nog steeds een hoofdletter", schoneTekst("Eerst meten. daarna schalen."), "Eerst meten. Daarna schalen.");

console.log("\nReview visueel #7: drie decimalen bij een verhouding of percentage");
gelijk("ROAS 3.456", nlDecimalen("ROAS 3.456"), "ROAS 3,46");
gelijk("ROAS: 3.456", nlDecimalen("ROAS: 3.456"), "ROAS: 3,46");
gelijk("CTR 1.250%", nlDecimalen("CTR 1.250%"), "CTR 1,25%");
gelijk("1.250% los", nlDecimalen("steeg 1.250%"), "steeg 1,25%");
gelijk("CTR van 2.125", nlDecimalen("een CTR van 2.125"), "een CTR van 2,13");
gelijk("duizendtal blijft", nlDecimalen("1.250 klikken"), "1.250 klikken");
gelijk("CPA 1.250 blijft (kan € 1.250 zijn)", nlDecimalen("CPA 1.250"), "CPA 1.250");

console.log("\nA12: ontdubbelen");
check("ernstRang kent Nederlands", ernstRang("hoog") < ernstRang("midden") && ernstRang("midden") < ernstRang("laag") && ernstRang("critical") < ernstRang("hoog"));
{
  const items = [
    { title: "[Stap 1] Account: data_integrity", severity: "high" },
    { title: "[Stap 2] Account: data_integrity", severity: "critical" },
    { title: "[Stap 1] Campagne: CPA", severity: "medium" },
  ];
  const uit = ontdubbel(items, (x) => x.title, (x) => x.severity);
  check("twee gelijke titels worden één", uit.length === 2, JSON.stringify(uit));
  check("de zwaarste blijft, op de plek van de eerste", uit[0].severity === "critical");
}

console.log("\nA14: ICE");
gelijk("7.7 wordt 7,7", iceGetal(7.7), "7,7");
gelijk("7.66 wordt 7,7", iceGetal(7.66), "7,7");
gelijk("8 blijft 8", iceGetal(8), "8");
gelijk("geen score", iceGetal(null), "—");

console.log("\nA13: datums");
gelijk("Deadline", toonDatum("2026-09-04"), "4 sep 2026");
gelijk("met tijd", toonDatum("2026-12-08T10:00:00Z"), "8 dec 2026");
gelijk("geen datum", toonDatum("Deze week"), "Deze week");
// Review visueel #13: een run om 23:30 UTC is in Nederland al de volgende dag.
gelijk("23:30Z is in Nederland de volgende dag (winter)", toonDatum("2026-12-08T23:30:00Z"), "9 dec 2026");
gelijk("22:30Z in de zomer ook", toonDatum("2026-07-08T22:30:00.000Z"), "9 jul 2026");
gelijk("met offset", toonDatum("2026-12-08T23:30:00+00:00"), "9 dec 2026");
gelijk("kale datum blijft die dag", toonDatum("2026-12-08"), "8 dec 2026");
gelijk("in lopende tekst", toonAnalyseTekst("GRN 2026 (2026-11-04)"), "GRN 2026 (4 nov 2026)");

// Review 11 december 2026: kapAfOpWoord kon max + 1 opleveren, en een natuurlijke taaktitel van precies 80
// tekens verloor in schoneTitel zijn laatste woord.
{
  const zonderSpatie = "Containment: " + "x".repeat(100);
  check("kapAfOpWoord: nooit langer dan max, ook zonder woordgrens", kapAfOpWoord(zonderSpatie, 80).length === 80 && kapAfOpWoord(zonderSpatie, 80).endsWith("…"), String(kapAfOpWoord(zonderSpatie, 80).length));
  for (const n of [79, 80, 81, 95, 140]) {
    const t = ("Containment: Verlaag het budget op de campagne " + "woord ".repeat(30)).slice(0, n).trim();
    const uit = kapAfOpWoord(t, TAAKTITEL_MAX);
    check(`taaktitel van ${t.length} tekens: hoogstens ${TAAKTITEL_MAX}, nooit precies 80`, uit.length <= TAAKTITEL_MAX && uit.length !== 80, `${uit.length}`);
  }
  const bron = readFileSync(join(process.cwd(), "lib/analysis/monthly-structured.ts"), "utf8");
  check("de maandroute kapt op TAAKTITEL_MAX", /kapAfOpWoord\(`\$\{strategyLabel\([^\n]*, TAAKTITEL_MAX\)/.test(bron));
  // Een nieuwe titel die de route NIET afkapte (79 tekens) houdt in schoneTitel zijn laatste woord.
  const heel = "Containment: Verlaag het dagbudget van de brandcampagne tot de meting klopt ok";
  check("een natuurlijke titel onder 80 tekens blijft heel", heel.length <= TAAKTITEL_MAX && schoneTitel(heel).tekst.endsWith("klopt ok") && !schoneTitel(heel).afgekapt, `${heel.length} ${schoneTitel(heel).tekst}`);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
