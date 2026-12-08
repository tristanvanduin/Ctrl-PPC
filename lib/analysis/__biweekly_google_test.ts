// De Google-biweekly: toetsen in plaats van bevestigen, impressieaandeel en zoektermen, en een stap
// zonder data zonder model.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__biweekly_google_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// Doorlichting december 2026, punt 9. De vastgelegde Google-biweekly van demo-greentech (6 december,
// eval_fixtures) liet drie dingen zien:
// - De preambule eiste "Verwijs in elke stap expliciet terug naar de maandanalyse", met
//   voorbeeldzinnen als "Zoals geïdentificeerd in de maandanalyse...". Elke campagne ontwikkelde zich
//   daarna "conform verwachting"; geen enkele verwachting werd weerlegd.
// - Stap 3 kreeg "## Ad Group Performance" met "[]" en schreef toch per ad group een ontwikkeling
//   en drie bevindingen, afgeleid uit de takenlijst. Stap 4 idem met een lege device-tabel.
// - Geen impressieaandeel: "Brand opschalen" bleef staan, terwijl het verlies op budget van Brand in
//   ads_campaign_impression_share 1% is. Meer budget koopt daar niets.
//
// De rijen hieronder zijn letterlijk overgenomen uit ads_campaign_impression_share van demo-greentech
// (SELECT op 6 december 2026, maand 2026-12).

import fs from "node:fs";
import path from "node:path";
import {
  buildBiWeeklyStep1Prompt,
  buildBiWeeklyStep2Prompt,
  buildBiWeeklyStep3Prompt,
  buildBiWeeklyStep4Prompt,
} from "../prompts/sop-prompts";
import {
  GEEN_MODEL,
  geenDataUitvoer,
  beoordeelImpressieaandeel,
  impressieaandeelBlok,
  impressieaandeelRijen,
  stap3DataBlokken,
  stap3HeeftData,
  zoektermenLaatstePeriode,
} from "./biweekly-google-data";
import { toPromptTable } from "./prompt-table";
import { bouwBronFeiten, toetsTekst } from "./brondata-toets";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const DOELEN = "## Doelstellingen\n- CPA target: €45";
const MAAND = "## Uit de laatste maandanalyse\n- [H1] Brand opschalen verhoogt het rendabele volume.";
const OUDE_EIS = "Verwijs in elke stap expliciet terug naar de maandanalyse";

// Zelfde regex als extractTopFindings in app/api/analysis/biweekly/route.ts.
const TOP3 = /TOP 3 BEVINDINGEN STAP (\d+):/;

console.log("De Google-preambule toetst, de andere kanalen zijn onveranderd");
{
  const g1 = buildBiWeeklyStep1Prompt(DOELEN, "ecommerce_cpa", MAAND);
  check("google: de oude bevestig-eis is weg", !g1.includes(OUDE_EIS));
  check("google: geen voorbeeldzin 'Zoals geïdentificeerd in de maandanalyse'", !g1.includes("Zoals geïdentificeerd in de maandanalyse"));
  check("google: vraagt een oordeel per verwachting", g1.includes("HOUDT STAND") && g1.includes("HOUDT NIET") && g1.includes("NOG NIET TE BEOORDELEN"));
  check("google: de maandanalyse is geen bewijs", /geen bewijs/.test(g1));
  check("google: een taak is geen bewijs voor een oordeel", /taak is nooit het\s+bewijs/.test(g1));
  check("google: de maandanalyse-context staat er nog", g1.includes(MAAND));
  check("google stap 1: toetst KPI-verwachtingen", g1.includes("Toets elke KPI-verwachting"));
  check("google stap 1: geen 'conform verwachting / afwijkend' meer", !g1.includes("[conform verwachting / afwijkend]"));

  for (const kanaal of ["meta_ads", "linkedin_ads", "microsoft_ads"] as const) {
    const p = buildBiWeeklyStep1Prompt(DOELEN, "leadgen_cpa", MAAND, kanaal);
    check(`${kanaal}: houdt zijn bestaande instructie`, p.includes(OUDE_EIS) && !p.includes("HOUDT STAND"));
  }
}

console.log("\nStap 2: impressieaandeel met budget en rang apart");
{
  const g2 = buildBiWeeklyStep2Prompt(DOELEN, "ecommerce_cpa", MAAND);
  check("noemt verlies op BUDGET en op RANG apart", g2.includes("verlies op BUDGET") && g2.includes("verlies op RANG"));
  check("de actiekandidaat is voorberekend en wordt overgenomen", g2.includes("VOORBEREKENDE actiekandidaat") && g2.includes("beslis niet zelf"));
  // Review ronde 2: een onvoorwaardelijke rangregel stuurde naar een bodverhoging op GRA, dat op
  // koers ligt (S11). Bod of kwaliteit alleen als de campagne haar doel niet haalt.
  check("rang op doel of zonder doel: diagnose, geen ingreep", /Verlies op rang bij een campagne die haar doel haalt, of zonder doel[\s\S]{0,120}zonder ingreep/.test(g2));
  check("geen onvoorwaardelijke rangregel meer", !/Verlies op rang: bod, kwaliteit of advertentierelevantie\. Meer budget lost dat niet op/.test(g2));
  check("budgetregel draagt de volumegrens van 10 conversies", /minimaal 10 conversies/.test(g2));
  check("geen schaaladvies voor een Search-campagne zonder impressieaandeel", /Search-campagne die niet in de tabel met het impressieaandeel[\s\S]{0,80}geen advies om budget te verhogen/.test(g2));
  check("PMax/Display/Shopping: geen schaalverbod, wel CPA/ROAS tegen doel", /Performance Max, Display, Shopping\): onderbouw een\s+budgetadvies niet met impressieaandeel, maar met CPA of ROAS tegen het doel/.test(g2));
  check("dataregel noemt campaign_impression_share", g2.includes("campaign_impression_share"));
  check("meta stap 2 noemt geen impressieaandeel", !buildBiWeeklyStep2Prompt(DOELEN, "leadgen_cpa", MAAND, "meta_ads").includes("verlies op RANG"));
}

console.log("\nStap 3: ad groups en zoektermen, niets buiten de tabel");
{
  const g3 = buildBiWeeklyStep3Prompt(DOELEN, "ecommerce_cpa", MAAND);
  check("titel is Ad Group & Zoektermen", g3.includes("## Stap 3: Ad Group & Zoektermen"));
  check("vraagt welke termen de conversies dragen", g3.includes("welke termen dragen de conversies"));
  check("verbiedt ontwikkeling van wat niet in de tabel staat", /niet in de tabel staat, is NOG NIET TE BEOORDELEN/.test(g3));
  check("de top-3 blijft voor een stap mét data", TOP3.test(g3));
}

console.log("\nStap 4 zonder device-data: alleen de Eindconclusie");
{
  const met = buildBiWeeklyStep4Prompt(DOELEN, "ecommerce_cpa", MAAND);
  const zonder = buildBiWeeklyStep4Prompt(DOELEN, "ecommerce_cpa", MAAND, "google_ads", { stap4ZonderData: true });
  check("met data: top-3 voor stap 4", /TOP 3 BEVINDINGEN STAP 4/.test(met));
  check("met data: device-werkwijze", met.includes("Device-specifieke afwijkingen"));
  check("zonder data: geen top-3-sjabloon voor stap 4", !/TOP 3 BEVINDINGEN STAP 4:/.test(zonder));
  check("zonder data: geen device-werkwijze", !zonder.includes("Device-specifieke afwijkingen"));
  check("zonder data: verbiedt device-cijfers", zonder.includes("noem geen device-cijfers"));
  check("zonder data: de Eindconclusie blijft", zonder.includes("## Eindconclusie") && zonder.includes("### 2 Hypotheses"));
  // Zonder de optie verandert er voor de andere kanalen niets.
  const metaStandaard = buildBiWeeklyStep4Prompt(DOELEN, "leadgen_cpa", MAAND, "meta_ads");
  check("meta zonder optie: eigen stap 4 met top-3", metaStandaard.includes("Frequency & Verzadiging") && /TOP 3 BEVINDINGEN STAP 4/.test(metaStandaard));
}

console.log("\nImpressieaandeel: procenten, budget en rang apart");
{
  // ads_campaign_impression_share, demo-greentech, 2026-12 (letterlijk).
  const rijen = [
    { campaign_name: "GreenTech|Brand", campaign_type: "SEARCH", month: "2026-12-01", search_impression_share: "0.93", search_budget_lost_is: "0.01", search_rank_lost_is: "0.03", daily_budget: "20", budget_utilization: "0.8" },
    { campaign_name: "GRT|Search|NL", campaign_type: "SEARCH", month: "2026-12-01", search_impression_share: "0.55", search_budget_lost_is: "0.28", search_rank_lost_is: "0.05", daily_budget: "140", budget_utilization: "0.97" },
    { campaign_name: "GRT|Performance Max", campaign_type: "PERFORMANCE_MAX", month: "2026-12-01", search_impression_share: null, search_budget_lost_is: null, search_rank_lost_is: null, daily_budget: "90", budget_utilization: null },
  ];
  const uit = impressieaandeelRijen(rijen);
  const brand = uit.find((r) => r.campagne === "GreenTech|Brand");
  const nl = uit.find((r) => r.campagne === "GRT|Search|NL");
  const pmax = uit.find((r) => r.campagne === "GRT|Performance Max");
  check("Brand: verloren op budget 1%", brand?.verloren_op_budget_pct === 1, JSON.stringify(brand));
  check("Brand: verloren op rang 3%", brand?.verloren_op_rang_pct === 3);
  check("Search NL: verloren op budget 28%", nl?.verloren_op_budget_pct === 28);
  check("Search NL: impressieaandeel 55%", nl?.impressieaandeel_pct === 55);
  check("PMax zonder Search-IS: null, geen 0", pmax?.impressieaandeel_pct === null && pmax?.verloren_op_budget_pct === null);
  check("maand als JJJJ-MM", brand?.maand === "2026-12");
  const leeg = impressieaandeelBlok(beoordeelImpressieaandeel({ rijen: [], periodEnd: "2026-12-06" }), toPromptTable);
  check("zonder rijen: een zin, geen lege tabel", !leeg.includes("[]") && leeg.includes("Geen impressieaandeel-rijen"));
  // Review ronde 2: het verbod gold voor het hele account, ook voor PMax en Display.
  check("zonder rijen: schaalverbod alleen voor Search", leeg.includes("voor Search-campagnes geen advies om budget te verhogen") && !/Geen impressieaandeel-rijen voor deze periode\. Geef geen advies/.test(leeg));
  check("zonder rijen: andere types op CPA of ROAS met volumegrens", leeg.includes("Voor andere campagnetypes alleen met CPA of ROAS binnen het doel en minimaal 10 conversies"));
}

console.log("\nActiekandidaat per Search-campagne: dezelfde regels als de impressieaandeel-analyse");
{
  // ads_campaign_impression_share, demo-greentech, 2026-11 en 2026-12 (SELECT 6 december 2026,
  // letterlijk; de seed kopieert november naar december). Geen client_targets voor demo-greentech.
  const demo = (maand: string) => [
    { campaign_id: "demo-gra-search-us", campaign_name: "GRA | Search | US", campaign_type: "SEARCH", month: maand, conversions: "30", cost: "3000", search_budget_lost_is: "0.04", search_rank_lost_is: "0.22", budget_utilization: "0.7" },
    { campaign_id: "demo-greentech-brand", campaign_name: "GreenTech | Brand", campaign_type: "SEARCH", month: maand, conversions: "45", cost: "500", search_budget_lost_is: "0.01", search_rank_lost_is: "0.03", budget_utilization: "0.8" },
    { campaign_id: "demo-grt-search-nl", campaign_name: "GRT | Search | NL", campaign_type: "SEARCH", month: maand, conversions: "26", cost: "4200", search_budget_lost_is: "0.28", search_rank_lost_is: "0.05", budget_utilization: "0.97" },
  ];
  const rijen = [...demo("2026-11-01"), ...demo("2026-12-01")];
  const zonderDoel = beoordeelImpressieaandeel({ rijen, periodEnd: "2026-12-06" });
  const actie = (b: ReturnType<typeof beoordeelImpressieaandeel>, naam: string) => String(b.acties.find((a) => a.campagne === naam)?.actiekandidaat ?? "");
  check("peilmaand is de laatste afgesloten maand, niet de lopende", zonderDoel.peilmaand === "2026-11", String(zonderDoel.peilmaand));
  check("drie Search-campagnes beoordeeld", zonderDoel.acties.length === 3);
  // S11: GRA ligt op koers. Zonder doel geen bodverhoging, wel de diagnose (S13: GRA verliest op rang).
  check("GRA zonder doel: rang benoemen, geen ingreep", actie(zonderDoel, "GRA | Search | US").startsWith("verlies op rang benoemen, geen ingreep"), actie(zonderDoel, "GRA | Search | US"));
  check("GRA: oorzaak rang", zonderDoel.acties.find((a) => a.campagne === "GRA | Search | US")?.oorzaak === "rang");
  // S13-ontwerp: GRT is budget-gelimiteerd maar de CPA is te hoog: eerst efficiëntie.
  const grt = actie(zonderDoel, "GRT | Search | NL");
  check("GRT: geen budgetverhoging, eerst efficiëntie", grt.startsWith("geen budgetverhoging") && grt.includes("eerst efficiëntie"), grt);
  check("GRT: oorzaak budget", zonderDoel.acties.find((a) => a.campagne === "GRT | Search | NL")?.oorzaak === "budget");
  // De valse melding van 6 december: "Brand opschalen". Brand verliest samen 4%.
  check("Brand: geen ingreep, verlies onder 5%", actie(zonderDoel, "GreenTech | Brand").startsWith("geen ingreep"));
  check("geen enkele campagne krijgt meer budget", !zonderDoel.acties.some((a) => String(a.actiekandidaat).includes("meer budget onderbouwd")));

  const doelGehaald = beoordeelImpressieaandeel({ rijen, periodEnd: "2026-12-06", cpaDoel: 120 });
  check("GRA op CPA-doel 120 (CPA 100): geen ingreep", actie(doelGehaald, "GRA | Search | US").includes("geen ingreep: de campagne haalt haar doel"));
  const doelGemist = beoordeelImpressieaandeel({ rijen, periodEnd: "2026-12-06", cpaDoel: 80 });
  check("GRA mist CPA-doel 80: bod of kwaliteit", actie(doelGemist, "GRA | Search | US").includes("bod, kwaliteit of advertentierelevantie"));
  const roas = beoordeelImpressieaandeel({ rijen, periodEnd: "2026-12-06", roasDoel: 4,
    campagneRijen: [{ campaign_name: "GRA | Search | US", month: "2026-11-01", cost: 3000, conversions_value: 15000 }] });
  check("ROAS-doel: GRA met ROAS 5 haalt het doel", actie(roas, "GRA | Search | US").includes("haalt haar doel"));

  // Volumegrens: een budget-gedreven campagne met 3 conversies en een CPA onder het doel.
  const dun = beoordeelImpressieaandeel({ periodEnd: "2026-12-06", cpaDoel: 100, rijen: [
    { campaign_id: "x", campaign_name: "Dun", month: "2026-11-01", conversions: 3, cost: 150, search_budget_lost_is: 0.3, search_rank_lost_is: 0.02 },
  ] });
  check("3 conversies: geen budgetverhoging, minimum 10", actie(dun, "Dun").includes("geen budgetverhoging") && actie(dun, "Dun").includes("minimum 10"), actie(dun, "Dun"));
  const vol = beoordeelImpressieaandeel({ periodEnd: "2026-12-06", cpaDoel: 100, rijen: [
    { campaign_id: "x", campaign_name: "Vol", month: "2026-11-01", conversions: 40, cost: 2000, search_budget_lost_is: 0.3, search_rank_lost_is: 0.02 },
  ] });
  check("40 conversies op CPA 50 onder doel 100: meer budget onderbouwd", actie(vol, "Vol") === "meer budget onderbouwd", actie(vol, "Vol"));

  // De lopende maand telt niet als peilmaand: begin december zijn dat een paar dagen.
  const alleenLopend = beoordeelImpressieaandeel({ rijen: demo("2026-12-01"), periodEnd: "2026-12-06" });
  check("alleen de lopende maand: geen actiekandidaten", alleenLopend.peilmaand === null && alleenLopend.acties.length === 0);
  check("alleen de lopende maand: zegt dat het geen oordeel draagt", impressieaandeelBlok(alleenLopend, toPromptTable).includes("Gebruik het niet voor HOUDT STAND of HOUDT NIET"));

  // Review ronde 1: verouderde data mag geen oordeel dragen.
  const oud = beoordeelImpressieaandeel({ rijen: demo("2026-09-01"), periodEnd: "2026-12-06" });
  check("drie maanden oud: verouderd, geen acties", oud.peilmaand === null && oud.verouderdeMaand === "2026-09" && oud.acties.length === 0);
  const oudBlok = impressieaandeelBlok(oud, toPromptTable);
  check("verouderd blok noemt de maand en verbiedt het oordeel", oudBlok.includes("Verouderd: het jongste impressieaandeel is van 2026-09") && /gebruik het niet voor HOUDT STAND of HOUDT NIET/i.test(oudBlok));
  check("verouderd blok: geen actietabel", !oudBlok.includes("Actiekandidaat per Search-campagne"));

  const blok = impressieaandeelBlok(zonderDoel, toPromptTable);
  check("blok noemt budget en rang apart in de kop", blok.includes("verlies op budget en op rang apart"));
  check("blok draagt de kolommen", blok.includes("verloren_op_budget_pct") && blok.includes("verloren_op_rang_pct"));
  check("blok draagt de actietabel met peilmaand", blok.includes("peilmaand 2026-11") && blok.includes("actiekandidaat"));

  // Review ronde 1: de brondata-toets kreeg de ruwe fracties, het model de procenten. Bij een
  // budgetbenutting boven 1 (gads-5690148117: 3,2257) las "322,6%" als verzonnen.
  const over = { campaign_id: "y", campaign_name: "Over", month: "2026-11-01", conversions: 5, cost: 300, search_impression_share: "0.451", search_budget_lost_is: "0.283", search_rank_lost_is: "0.1", budget_utilization: "3.2257" };
  const b = beoordeelImpressieaandeel({ rijen: [over], periodEnd: "2026-12-06" });
  const feiten = bouwBronFeiten([b.rijen, b.acties]);
  const getoetst = toetsTekst("Over: budgetbenutting 322,6%, verloren op budget 28,3%, impressieaandeel 45,1%.", feiten);
  check("brondata kent 322,6% uit de getoonde vorm", getoetst.length === 3 && getoetst.every((c) => c.herleidbaar), JSON.stringify(getoetst.map((c) => [c.tekst, c.herleidbaar])));
}

console.log("\nZoektermen: de laatste afgesloten maand, de duurste plus de converterende");
{
  const rijen: Array<Record<string, unknown>> = [];
  // Oudere maand: mag er niet in.
  rijen.push({ month: "2026-10-01", search_term: "oud", cost: 999, conversions: 9 });
  // Laatste afgesloten maand: 50 dure termen zonder conversie, en een goedkope term met conversies.
  for (let i = 0; i < 50; i++) rijen.push({ month: "2026-11-01", search_term: `duur ${i}`, cost: 100 + i, clicks: i < 25 ? 10 : 40, conversions: 0, campaign_name: "GRT | Search | NL" });
  rijen.push({ month: "2026-11-01", search_term: "kas kopen", cost: 3, conversions: 2, conversions_value: 400 });
  // Lopende maand: twee dagen data. Review ronde 2: die verdrong de volle novembermaand.
  rijen.push({ month: "2026-12-01", search_term: "twee dagen", cost: 500, clicks: 30, conversions: 0 });
  const sel = zoektermenLaatstePeriode(rijen, "2026-12-03");
  check("selectie op 3 december: de novembertermen", sel.maand === "2026-11", String(sel.maand));
  check("geen term uit de lopende maand", !sel.rijen.some((r) => r.zoekterm === "twee dagen"));
  check("geen term uit een oudere maand", !sel.rijen.some((r) => r.zoekterm === "oud"));
  check("de duurste staat erin", sel.rijen.some((r) => r.zoekterm === "duur 49"));
  check("de goedkope converterende term staat erin", sel.rijen.some((r) => r.zoekterm === "kas kopen" && r.conversies === 2 && r.conversiewaarde === 400));
  check("begrensd op 40 + de converterende", sel.rijen.length === 41, String(sel.rijen.length));
  check("totaal in de maand voor de kop", sel.totaalInMaand === 51);
  check("geen rijen: maand null", zoektermenLaatstePeriode([], "2026-12-03").maand === null);
  // Nul conversies is pas bewijs vanaf 25 klikken.
  check("40 klikken zonder conversie: bewijs", sel.rijen.find((r) => r.zoekterm === "duur 49")?.nul_conversies_is_bewijs === "ja");
  check("10 klikken zonder conversie: geen bewijs", String(sel.rijen.find((r) => r.zoekterm === "duur 20")?.nul_conversies_is_bewijs).startsWith("nee"));
  check("term met conversies: n.v.t.", sel.rijen.find((r) => r.zoekterm === "kas kopen")?.nul_conversies_is_bewijs === "n.v.t.");

  // Review ronde 1: een zoektermsync die stokt gaf drie maanden oude termen als nieuwe periode.
  const oud = zoektermenLaatstePeriode([{ month: "2026-09-01", search_term: "sept", cost: 50, conversions: 1 }], "2026-12-06");
  check("drie maanden oud: geen rijen, verouderde maand genoemd", oud.rijen.length === 0 && oud.verouderdeMaand === "2026-09");
  check("verouderd telt niet als data voor stap 3", !stap3HeeftData({ adgroups: [], zoektermen: oud }));
  const oudBlok = stap3DataBlokken({ adgroups: [{ ad_group_name: "a" }], zoektermen: oud, tabel: toPromptTable });
  check("verouderd blok zegt het, zonder de oude termen", oudBlok.includes("van 2026-09, ouder dan de laatste afgesloten maand") && !oudBlok.includes("sept"));

  const g3 = buildBiWeeklyStep3Prompt(DOELEN, "ecommerce_cpa", MAAND);
  check("stap 3: verspiller alleen met bewijs, anders geen uitsluitadvies", /nul_conversies_is_bewijs "ja"[\s\S]{0,140}geen advies om hem uit te sluiten/.test(g3));
}

console.log("\nStap 3 zonder data: geen model, geen top-3; met data: geen '[]'");
{
  const leeg = { adgroups: [], zoektermen: zoektermenLaatstePeriode([], "2026-12-06") };
  check("geen ad groups en geen zoektermen: geen data", !stap3HeeftData(leeg));
  check("alleen zoektermen: wel data", stap3HeeftData({ adgroups: [], zoektermen: zoektermenLaatstePeriode([{ month: "2026-11-01", search_term: "x", cost: 1, conversions: 0 }], "2026-12-06") }));
  check("alleen ad groups: wel data", stap3HeeftData({ adgroups: [{ ad_group_name: "a" }], zoektermen: leeg.zoektermen }));

  const vast = geenDataUitvoer("stap 3 (Ad Group & Zoektermen)", "ad group- en zoektermrijen");
  check("vaste tekst draagt geen top-3", !TOP3.test(vast));
  check("vaste tekst zegt geen data", vast.startsWith("Geen data.") && vast.includes("NOG NIET TE BEOORDELEN"));
  check("model_used van een vaste stap", GEEN_MODEL === "runtime-fallback");

  const blokken = stap3DataBlokken({
    adgroups: [],
    zoektermen: zoektermenLaatstePeriode([{ month: "2026-11-01", search_term: "kas kopen", cost: 3, conversions: 2 }], "2026-12-06"),
    tabel: toPromptTable,
  });
  check("lege ad group-tabel gaat niet als '[]' mee", !blokken.includes("[]"));
  check("lege ad group-tabel: verbod op ontwikkeling", blokken.includes("Schrijf niets over de ontwikkeling van ad groups"));
  check("zoektermkop noemt de maand", blokken.includes("maand 2026-11"));
  check("zoektermtabel draagt conversies", blokken.includes("conversies") && blokken.includes("kas kopen"));
}

console.log("\nDe route: Google-pad leest IS en zoektermen, en roept geen model aan zonder data");
{
  const bron = fs.readFileSync(path.join(process.cwd(), "app/api/analysis/biweekly/route.ts"), "utf8");
  const start = bron.indexOf("async function runGoogleBiWeeklyAnalysis(");
  const eind = bron.indexOf("function aggregateDailyToMonthly(");
  const google = bron.slice(start, eind);
  check("google-pad gevonden", start > 0 && eind > start);
  check("leest ads_campaign_impression_share", google.includes('from("ads_campaign_impression_share")'));
  check("met budget- en rangverlies", google.includes("search_budget_lost_is") && google.includes("search_rank_lost_is"));
  check("leest ads_search_terms_monthly met conversies", /from\("ads_search_terms_monthly"\)[\s\S]{0,200}conversions/.test(google));
  check("stap 2 krijgt het impressieaandeelblok", google.includes("impressieaandeelBlok(impressieaandeel, toPromptTable)"));
  check("de actiekandidaat krijgt het CPA- en ROAS-doel", /beoordeelImpressieaandeel\(\{[\s\S]{0,200}cpaDoel: bwResolvedTargets\.cpa[\s\S]{0,80}roasDoel: bwResolvedTargets\.roas/.test(google));
  check("IS-query haalt conversies en kosten op", /ads_campaign_impression_share"\)\s*\.select\("campaign_id, campaign_name, campaign_type, month, conversions, cost,/.test(google));
  check("zoektermquery sluit de lopende maand uit", /ads_search_terms_monthly[\s\S]{0,300}\.lte\("month", `\$\{afgeslotenMaandVan\(periodEnd\)\}-01`\)/.test(google));
  check("stap 3 kiest vasteStap zonder data", /!stap3HeeftData\([\s\S]{0,40}\)\s*\?\s*await vasteStap\(/.test(google));
  check("stap 3 krijgt geen '[]'-tabel meer", !google.includes("toPromptTable(adgroupResult.data"));
  // Naast normBron (één norm per analyse, __benchmark_norm_test.ts) in hetzelfde optie-object.
  check("stap 4 geeft stap4ZonderData door", /\{ stap4ZonderData(, normBron)? \}/.test(google));
  check("de oude terugkoppelzin is weg", !google.includes("Koppel bevindingen terug aan de maandanalyse"));
  check("brondata-toets kent de getoonde rijen", /bronFeiten:[^\n]*impressieaandeel\.rijen, impressieaandeel\.acties, zoektermen\.rijen/.test(google));

  const vasteStapBron = bron.slice(bron.indexOf("async function vasteStap("), start);
  check("vasteStap roept geen model aan", vasteStapBron.length > 0 && !/runStep\(|callNiveau\(|callOpenRouter\(/.test(vasteStapBron));
  check("vasteStap logt nul tokens", vasteStapBron.includes("tokens_used: 0"));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
