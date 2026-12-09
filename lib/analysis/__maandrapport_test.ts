// De eindtekst van de Google-maandanalyse: keuring, nabewerking en aanbevelingen uit de stapacties.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maandrapport_test.ts
//
// Regressie op de eerste echte maandanalyse (Meubelvoorbeeld.com, gads-9990001234, november 2026).
// De jury gaf 3,5 uit 10; de kwaliteitspoort keurde hem goed en de zelfscore zei "Red flags: Geen".
// __fixtures__/maandrun-2026-11-gads-9990001234.md is die uitvoer, ongewijzigd. De poort moet hem
// nu afkeuren, om de redenen die de jury vond. __fixtures__/...-stappen.json zijn de stapuitvoeren
// van dezelfde run; daarop draait de nieuwe opbouw, en die moet de sjabloonfouten niet meer maken.

import { readFileSync } from "node:fs";
import { keurMaandrapport, heeftStatusUitleg, vindKrimpendeMarkt, berekendBovenaan, nabewerkMaandrapport, bouwSamenvatting, targetWordtVerwachting, runTotalen, MAX_SAMENVATTING_REGELS, type KeuringContext } from "./maandrapport";
import { analyseerMaandreeks, vindOnterechteBreuktaal, campagnetypeYoy } from "./maandreeks";
import { zonderBerekendeSecties } from "../eval/demo-scenarios";
import { validateMonthlyAcceptance, buildMonthlyQualityGate, dekkingsRegel } from "./monthly-acceptance";
import { buildStructuredMonthlyOutput, buildCoverageMarkdown, buildAppendixMarkdown, nietProbleemRegel, type ParsedStepOutput } from "./monthly-structured";
import { aanbevelingenUitStapacties, top3UitVerhaal, segmentactieToegestaan, MEETOBJECT } from "./maand-aanbevelingen";
import { canonicalizeFindings, clusterFindings } from "./canonicalize";
import { enforceSopCoverage } from "./coverage-enforcer";
import { stap6ZonderData, ontbrekendeDimensies } from "./maand-dekking";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

const fixture = (naam: string) => readFileSync(new URL(`./__fixtures__/${naam}`, import.meta.url).pathname, "utf8");
const RUN_MD = fixture("maandrun-2026-11-gads-9990001234.md");
const STAPPEN = JSON.parse(fixture("maandrun-2026-11-gads-9990001234-stappen.json")) as ParsedStepOutput[];

// ads_account_monthly van het account (oktober 2025 t/m november 2026).
const ACCOUNT = [
  ["2025-10-01", 18647.93, 140.46, 10117.03], ["2025-11-01", 27880.07, 148.18, 8990.97], ["2025-12-01", 27502.61, 159.90, 1351.25],
  ["2026-01-01", 28417.44, 156.42, 11518.36], ["2026-02-01", 28136.79, 87.22, 11908.34], ["2026-03-01", 27087.17, 71.45, 834.55],
  ["2026-04-01", 18179.23, 75.80, 780.94], ["2026-05-01", 26106.18, 79.49, 11802.33], ["2026-06-01", 26737.96, 81.36, 888.62],
  ["2026-07-01", 26881.21, 78.30, 68719.95], ["2026-08-01", 27408.68, 74.91, 48390.93], ["2026-09-01", 29884.79, 47.11, 20928.82],
  ["2026-10-01", 28217.45, 69.82, 87691.60], ["2026-11-01", 28758.10, 80.59, 3860.86],
].map(([month, cost, conversions, conversions_value]) => ({ month, cost, conversions, conversions_value }));
const MAANDREEKS = analyseerMaandreeks(ACCOUNT, "2026-11");

const CONTEXT: KeuringContext = {
  stappenZonderData: [{ nummer: 6, naam: "Product Performance" }],
  stapStatussen: STAPPEN.map((s) => ({ stap: s.stepNumber, status: s.status })),
  maandreeks: MAANDREEKS,
  weekdataPerEntiteit: false,
  targetsIngesteld: false,
  eisSamenvatting: true,
};

console.log("De uitvoer van 8 december wordt afgekeurd");
const fouten = keurMaandrapport(RUN_MD, CONTEXT);
const heeft = (code: string) => fouten.some((f) => f.startsWith(code));
check("K1 'Account: Account' als object", heeft("K1"), fouten.join("\n"));
check("K3 dezelfde handeling in meer dan twee secties", heeft("K3"));
check("K4 stap 1 OP SCHEMA naast stap 13 KRITIEK", heeft("K4"));
check("K5 stap 6 (zonder data) als bronstap", heeft("K5"));
check("K6 de zelfscore (Why-score 8.7, Red flags: Geen)", heeft("K6"));
check("K7 interne veldnamen (Materiële step-signalen, previous_value, Interne structured data verborgen)", heeft("K7") && /previous_value/.test(fouten.find((f) => f.startsWith("K7")) ?? ""));
check("K8 'target' zonder ingestelde doelen ('80.59 vs target 62')", heeft("K8"));
check("K9 'acute breuklijn' binnen de spreiding", heeft("K9"));
check("K10 'In week 2026-11-16 is een breuklijn' zonder weekdata", heeft("K10"));
check("K11 geen samenvatting bovenaan", heeft("K11"));

console.log("\nK12: 'krimpende zoekmarkt' terwijl Search groeide");
// Search ging jaar op jaar van 15.932 naar 26.890 vertoningen (+68,8%); de run schreef "in een
// krimpende zoekmarkt (-61,2% YoY impressies)" en stap 9 "krimpt de Amerikaanse markt structureel".
const k12 = keurMaandrapport(RUN_MD, { ...CONTEXT, zoekImpressiesYoy: 0.688 });
check("de run wordt afgekeurd op K12", k12.some((f) => f.startsWith("K12")), k12.join("\n"));
check("de zin van stap 9 wordt herkend", vindKrimpendeMarkt("In YoY-perspectief krimpt de Amerikaanse markt structureel qua volume.").length === 1);
check("een ontkenning niet", vindKrimpendeMarkt("De daling komt niet uit een krimpende zoekmarkt maar uit Display.").length === 0);
check("als Search ook daalde, mag het wel", !keurMaandrapport(RUN_MD, { ...CONTEXT, zoekImpressiesYoy: -0.2 }).some((f) => f.startsWith("K12")));

console.log("\nEn de poort blokkeert erop");
const acceptatie = validateMonthlyAcceptance({
  narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings: [], checkpointsRun: 3, stepCount: 0, expectedStepNumbers: [],
  deliverableMarkdown: RUN_MD, rapportFouten: fouten,
});
const ac21 = acceptatie.criteria.find((c) => c.id === "AC-21");
check("AC-21 faalt", ac21?.passed === false, JSON.stringify(ac21));
const poort = buildMonthlyQualityGate({ stepValidations: [], acceptance: acceptatie });
check("de kwaliteitspoort staat op blocked_acceptance", poort.passed === false && poort.state === "blocked_acceptance" && poort.blocking_reasons.some((r) => r.startsWith("AC-21")));
check("zonder rapportFouten geen AC-21 (Meta, LinkedIn, Microsoft ongewijzigd)", !validateMonthlyAcceptance({ narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings: [], checkpointsRun: 3 }).criteria.some((c) => c.id === "AC-21"));

console.log("\nK2: identieke beslisregels");
const k2 = keurMaandrapport(["## Recommendations", "", "Recommendation 1 (containment)", "Beslisregel: Houd dit aan als ROAS verbetert.", "", "Recommendation 2 (containment)", "Beslisregel: Houd dit aan als ROAS verbetert."].join("\n"), { stappenZonderData: [] });
check("twee aanbevelingen met dezelfde beslisregel", k2.some((f) => f.startsWith("K2")), k2.join("\n"));

console.log("\nAanbevelingen uit de stapacties van dezelfde run");
const CAMPAGNES = [
  "CP - Alfa Editions [TOF Exact Match] Top Locations 2025", "CP - Delta USA [TOF Exact Match] 2025", "Remarketing #2",
  "Shopping | Alfa - USA | Oct 2021", "CP - Bravo USA [BOF] High Conv.",
];
const stap13 = STAPPEN.find((s) => s.stepNumber === 13)!;
check("de top 3 uit het verhaal van stap 13 wordt gelezen", top3UitVerhaal(stap13.narrative).length === 3 && /Delta USA/.test(top3UitVerhaal(stap13.narrative)[2]));
const aanbevelingen = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: [6], campagnes: CAMPAGNES });
check("eerst meting: de eerste aanbeveling is de meetcontrole op een concreet object", aanbevelingen[0]?.route === "validation" && aanbevelingen[0].object === MEETOBJECT);
check("de mobiel-actie van stap 13 staat erin, op Alfa TOF", aanbevelingen.some((a) => /mobiele biedaanpassing op -50%/.test(a.handeling) && /Alfa Editions \[TOF/.test(a.object)));
check("Remarketing #2 pauzeren staat erin", aanbevelingen.some((a) => /Pauzeer campagne Remarketing #2/.test(a.handeling) && a.object === "Remarketing #2"));
// Het doel van die aanbeveling nam de verwachte impact van het model over: "Bespaart circa €608 per
// maand plus €599,56 aan audience-spend". De doelgroep zit binnen dezelfde campagne: samen ongeveer
// 608, niet 1.208. Met de maandtabel wordt de besparing berekend; zonder gaat het bedrag eruit.
const remarketingZonder = aanbevelingen.find((a) => a.object === "Remarketing #2");
check("zonder maandtabel: geen bedragen van het model in het doel", remarketingZonder != null && !/599,56|1\.208|608/.test(remarketingZonder.doel), remarketingZonder?.doel);
const metKosten = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: [6], campagnes: CAMPAGNES, kostenFocusmaand: new Map([["Remarketing #2", 608.37]]), focusMaand: "2026-11" });
const remarketing = metKosten.find((a) => a.object === "Remarketing #2");
check("met maandtabel: de besparing is de kosten van de campagne in november (608,37)", remarketing != null && /€608,37 in 2026-11/.test(remarketing.doel), remarketing?.doel);
check("en noemt de audience-spend (599,56) of een opgeteld totaal niet", remarketing != null && !/599,56|1\.20\d/.test(remarketing.doel));
// Het etiket van het model ("; dit is containment") lekte in de handeling voor de klant.
check("geen etiket 'dit is containment' in een handeling", aanbevelingen.every((a) => !/dit is containment/i.test(a.handeling)), aanbevelingen.map((a) => a.handeling).join(" | "));

console.log("\nApparaat- en uuracties alleen boven de segmentdrempel");
const zonderMobiel = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: [6], campagnes: CAMPAGNES, segmentAdvies: { apparaten: new Set(["DESKTOP"]), schemaBlokken: new Set() } });
check("mobiel onder de drempel: de mobiel-biedactie valt weg", !zonderMobiel.some((a) => /mobiele biedaanpassing/.test(a.handeling)), zonderMobiel.map((a) => a.handeling).join(" | "));
check("de andere acties blijven", zonderMobiel.some((a) => /Pauzeer campagne Remarketing #2/.test(a.handeling)));
const metMobiel = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: [6], campagnes: CAMPAGNES, segmentAdvies: { apparaten: new Set(["MOBILE", "DESKTOP"]), schemaBlokken: new Set() } });
check("mobiel boven de drempel: de actie blijft", metMobiel.some((a) => /mobiele biedaanpassing/.test(a.handeling)));
check("'zondag +20%' zonder blok met genoeg data: niet toegestaan", segmentactieToegestaan("Verhoog het bod op zondag 12:00-16:00 met 20%", { apparaten: new Set(), schemaBlokken: new Set(["TUESDAY|avond 18-24"]) }) === false);
check("'zondag +20%' met zondagmiddag boven de drempel: toegestaan", segmentactieToegestaan("Verhoog het bod op zondagmiddag met 20%", { apparaten: new Set(), schemaBlokken: new Set(["SUNDAY|middag 12-18"]) }) === true);
check("'beperk de avonden' zonder avondblok: niet toegestaan", segmentactieToegestaan("Beperk de avonduren dinsdag en zaterdag 19:00-22:00 met -40%", { apparaten: new Set(), schemaBlokken: new Set(["SUNDAY|middag 12-18"]) }) === false);
check("een gewone actie is geen segmentactie", segmentactieToegestaan("Pauzeer campagne Remarketing #2", { apparaten: new Set(), schemaBlokken: new Set() }) === null);
check("de budgetverschuiving naar Delta USA staat erin", aanbevelingen.some((a) => /Verplaats 20% van het budget/.test(a.handeling)));
check("wat op rendement stuurt, wacht op de meetcontrole", aanbevelingen.filter((a) => /Verplaats|biedaanpassing/.test(a.handeling)).every((a) => /Pas na de controle van de conversiemeting/.test(a.voorwaarde)));
check("geen enkel object 'Account'", aanbevelingen.every((a) => !/^account(:\s*account)?$/i.test(a.object)));
check("de actie van stap 6 (zonder data) telt niet", aanbevelingen.every((a) => a.bronstap !== 6 && !/Merchant Center/.test(a.handeling)));
check("geen twee gelijke beslisregels", new Set(aanbevelingen.map((a) => a.beslisregel)).size === aanbevelingen.length);

console.log("\nDe nieuwe opbouw op dezelfde stappen");
const stap6 = stap6ZonderData({ shoppingKosten: 4781.80, totaleKosten: 28758.10 });
const stappen = STAPPEN.map((s) => s.stepNumber === 6
  ? { ...s, narrative: stap6.narrative, log_entries: stap6.log_entries, actions: [{ actie: stap6.actie, campagne: stap6.campagne, deadline: "deze_week" as const, verwachte_impact: stap6.verwachte_impact }], step_conclusion: stap6.conclusie }
  : s);
const beschikbaar = { account: true, campaign: true, adgroup: true, competitor: true, search_term: true, creative: true, audience: true, device: true, geography: true, network: true, schedule: true, pmax_product_asset_groups: false, hypotheses_sprint_plan: true };
const canoniek = canonicalizeFindings(stappen.flatMap((s) => s.findings), beschikbaar);
const clusters = clusterFindings(canoniek.findings);
const structured = buildStructuredMonthlyOutput({
  parsedSteps: stappen,
  findings: canoniek.findings,
  clusters,
  coverage: enforceSopCoverage(clusters, beschikbaar).coverage,
  conclusionText: stap13.narrative,
  stapacties: { stappenZonderData: [6], campagnes: CAMPAGNES },
  weekdataPerEntiteit: false,
});
check("de eindaanbevelingen komen uit de stapacties", structured.final_sop.recommendations.some((r) => /Pauzeer campagne Remarketing #2/.test(r.handeling)), structured.final_sop.recommendations.map((r) => r.handeling).join(" | "));
check("geen 'Blokkeer vervolgwijzigingen' meer", !structured.final_sop.tasks.some((t) => /Blokkeer vervolgwijzigingen/.test(t.handeling)));
const samenvatting = bouwSamenvatting({ maandreeks: MAANDREEKS, aanbevelingen: structured.final_sop.recommendations, stappenZonderData: [{ nummer: 6, naam: "Product Performance" }] });
check(`de samenvatting heeft hooguit ${MAX_SAMENVATTING_REGELS} regels`, samenvatting.split("\n").slice(1).filter((r) => r.trim()).length <= MAX_SAMENVATTING_REGELS, samenvatting);
const dekking = dekkingsRegel(
  stappen.map((s) => ({ stepNumber: s.stepNumber, stepName: s.stepName, output: "", model: s.stepNumber === 6 ? "runtime-fallback" : "m", tokensUsed: 0, saved: true, latencyMs: 0, retries: 0 })),
  ontbrekendeDimensies(new Map([["region", { isAvailable: false, notes: "ophalen mislukt: getRegionPerformanceByMonth (400)" }], ["checkout_metrics", { isAvailable: false, notes: null }]]), { heeftPmax: false })
);
check("de dekkingsregel noemt de regio's met 'ophalen mislukt'", /regio's \(ophalen mislukt\)/.test(dekking ?? ""), dekking ?? "");
const nieuw = nabewerkMaandrapport(`${dekking}\n\n${samenvatting}\n\n${structured.deliverable_markdown}`, { targetsIngesteld: false, weekdataPerEntiteit: false });
const nieuweFouten = keurMaandrapport(nieuw, CONTEXT);
for (const code of ["K1", "K2", "K3", "K5", "K6", "K7", "K8", "K10", "K11"]) {
  check(`${code} komt in de nieuwe opbouw niet meer voor`, !nieuweFouten.some((f) => f.startsWith(code)), nieuweFouten.filter((f) => f.startsWith(code)).join("\n"));
}
check("geen 'Merchant Center koppeling' meer bij Shopping-spend", !/Merchant Center koppeling/.test(nieuw));
// K9 (breuktaal) zit in de modeltekst van deze run zelf ('acute breuklijn' in stap 1): die blijft
// de poort tegenhouden. Wat de code zelf schrijft, mag dat nooit doen.
check("K9 blijft staan op de modeltekst van deze run ('acute breuklijn' in stap 1)", nieuweFouten.some((f) => f.startsWith("K9")));

console.log("\nK4: tegenstrijdige statussen, met en zonder uitleg");
// Zonder uitleg (de run van 8 december): stap 1 OP SCHEMA, stap 13 KRITIEK, geen zin die zegt waarom.
check("zonder uitleg: K4", nieuweFouten.some((f) => f.startsWith("K4")));
// Met de uitleg die de prompt van stap 13 vraagt: stap 1 meet volume tegen de verwachting (80,59
// tegen 62), stap 13 het rendement. Eerst keurde K4 dit altijd af en strandde de run op AC-21.
const uitleg = "Stap 1 staat OP SCHEMA op volume tegen de verwachting (80,59 tegen 62); het account is KRITIEK op rendement (ROAS 0,13).";
const stappenMetUitleg = stappen.map((s) => s.stepNumber === 13 ? { ...s, narrative: `${uitleg}\n\n${s.narrative}`, step_conclusion: `${uitleg} ${s.step_conclusion ?? ""}` } : s);
const metUitleg = buildStructuredMonthlyOutput({
  parsedSteps: stappenMetUitleg, findings: canoniek.findings, clusters,
  coverage: enforceSopCoverage(clusters, beschikbaar).coverage, conclusionText: stappenMetUitleg[stappenMetUitleg.length - 1].narrative,
  stapacties: { stappenZonderData: [6], campagnes: CAMPAGNES }, weekdataPerEntiteit: false,
});
check("de uitleg van stap 13 staat in de eindtekst", metUitleg.deliverable_markdown.includes(uitleg));
const k4MetUitleg = keurMaandrapport(nabewerkMaandrapport(`${dekking}\n\n${samenvatting}\n\n${metUitleg.deliverable_markdown}`, { targetsIngesteld: false, weekdataPerEntiteit: false }), CONTEXT);
check("met uitleg: geen K4", !k4MetUitleg.some((f) => f.startsWith("K4")), k4MetUitleg.filter((f) => f.startsWith("K4")).join("\n"));
check("een kale opsomming is geen uitleg", !heeftStatusUitleg("Statussen: stap 1 OP SCHEMA, stap 13 KRITIEK."));

console.log("\nK9 gaat niet af op tekst die de code zelf schrijft");
// De code schreef 'Secundair en geen acuut probleem' (nietProbleemRegel) en 'dan een geïsoleerde
// crash' (een rationale). Binnen de spreiding, het normale geval, zou K9 daarop een volledig betaalde
// run blokkeren. Elke tekst in monthly-structured.ts moet dus door de breuktaalregel kunnen.
check("nietProbleemRegel (hoge ernst, actie nodig) gaat niet af op K9",
  vindOnterechteBreuktaal(nietProbleemRegel({ action_required: true, dominant_severity: "high", display_label: "Branded", evidence_summary: "x" }, () => "Budget Lost IS +22%."), MAANDREEKS).length === 0);
const bron = readFileSync(new URL("./monthly-structured.ts", import.meta.url).pathname, "utf8");
const codezinnen = bron.split("\n").filter((r) => !r.trim().startsWith("//") && !r.trim().startsWith("*"))
  .flatMap((r) => [...r.matchAll(/`([^`]{12,})`|"([^"]{12,})"/g)].map((m) => (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, "X")));
const breukInCode = codezinnen.filter((z) => vindOnterechteBreuktaal(z, MAANDREEKS).length > 0);
check("geen breuktaal in de vaste teksten van monthly-structured.ts", breukInCode.length === 0, breukInCode.join(" | "));

console.log("\nDe samenvatting: ook het type met de grootste daling in conversies");
// November tegen november per type (ads_campaign_monthly): Display verdween (1,31 mln vertoningen,
// 6,8 conversies), Shopping ging van 88,4 naar 15,9 conversies, Search groeide. Alleen op impressies
// wees de samenvatting DISPLAY aan; de jury noemt Shopping als de echte oorzaak.
const TYPES = campagnetypeYoy([
  { month: "2025-11-01", campaign_type: "DISPLAY", impressions: 1310000, conversions: 6.8 },
  { month: "2025-11-01", campaign_type: "SHOPPING", impressions: 1290000, conversions: 88.4 },
  { month: "2026-11-01", campaign_type: "SHOPPING", impressions: 446000, conversions: 15.9 },
  { month: "2025-11-01", campaign_type: "SEARCH", impressions: 15932, conversions: 40 },
  { month: "2026-11-01", campaign_type: "SEARCH", impressions: 26890, conversions: 52 },
] as never, "2026-11");
const metTypes = bouwSamenvatting({ maandreeks: MAANDREEKS, types: TYPES, aanbevelingen: [], stappenZonderData: [] });
check("de samenvatting noemt DISPLAY voor impressies en SHOPPING voor conversies (88,4 naar 15,9)", /impressies zit in DISPLAY/.test(metTypes) && /in conversies in SHOPPING \(88,4 naar 15,9\)/.test(metTypes), metTypes);

console.log("\nDe berekende bovenkant telt niet mee in de evaluatieset");
const bovenaan = berekendBovenaan([dekking, samenvatting]);
const metMerk = `${bovenaan}\n\n## Primary thread\n\nModeltekst.`;
check("scoorTegenScenarios knipt de samenvatting en de dekkingsregel weg", !zonderBerekendeSecties(metMerk).includes("Samenvatting") && !zonderBerekendeSecties(metMerk).includes("ROAS valt") && zonderBerekendeSecties(metMerk).includes("Modeltekst."));
check("K11 ziet de samenvatting dan nog als eerste kop, en telt de merktekens niet als regel", !keurMaandrapport(metMerk, { stappenZonderData: [], eisSamenvatting: true }).some((f) => f.startsWith("K11")), keurMaandrapport(metMerk, { stappenZonderData: [], eisSamenvatting: true }).join("\n"));

console.log("\nNabewerking");
check("een biedtarget blijft staan: 'CPA-target van 120', 'tROAS-target'", targetWordtVerwachting("Zet de CPA-target van 120 en de tROAS-target op 4") === "Zet de CPA-target van 120 en de tROAS-target op 4");
check("'verlaag het target naar 120' blijft staan (geen 'het verwachting')", targetWordtVerwachting("Verlaag het target naar 120.") === "Verlaag het target naar 120.");
check("maar 'vs target 62' nog wel", targetWordtVerwachting("conversies 80,59 vs target 62") === "conversies 80,59 vs verwachting 62");
check("'80.59 vs target 62' wordt 'verwachting'", targetWordtVerwachting("80.59 vs target 62") === "80.59 vs verwachting 62");
check("'maandtarget' wordt 'maandverwachting'", targetWordtVerwachting("verschil met maandtarget conversies") === "verschil met maandverwachting conversies");
check("een biedstrategie (Target CPA, TARGET_SPEND) blijft staan", targetWordtVerwachting("bidding=TARGET_SPEND, Target CPA 120") === "bidding=TARGET_SPEND, Target CPA 120");
check("met ingestelde doelen blijft 'target' staan", nabewerkMaandrapport("vs target 62", { targetsIngesteld: true, weekdataPerEntiteit: true }) === "vs target 62");

console.log("\nDekking: de huidige stapnummers");
const dekkingTabel = buildCoverageMarkdown(
  [{ dimension: "adgroup", status: "no_signal", findings_surfaced: 0, note: "Ad group analyse." }, { dimension: "geography", status: "covered", findings_surfaced: 2, note: "Land/regio." }] as never,
  STAPPEN
);
check("adgroup verwijst niet meer naar stap 3 (die bestaat niet)", !/stap 3\b/.test(dekkingTabel) && /adgroup: [^\n]*stap 1/.test(dekkingTabel), dekkingTabel);
check("geografie hoort bij stap 9, niet bij 11", /geography: [^\n]*stap 9/.test(dekkingTabel) && !/stap 11/.test(dekkingTabel));

console.log("\nDe bijlage zonder interne veldnamen en zonder weekclaims");
const bijlage = buildAppendixMarkdown(STAPPEN, { weekdataPerEntiteit: false });
check("geen 'Materiële step-signalen'", !/Materiële step-signalen/.test(bijlage));
check("geen 'Interne structured data verborgen': de logregels van stap 13 ('[Synthese A - Threads] ...') zijn tekst", !/Interne structured data verborgen/.test(bijlage) && /\[Synthese A - Threads\]/.test(bijlage));
check("geen 'previous_value'", !/previous_value/.test(bijlage));
check("geen 'In week 2026-11-16 is een breuklijn'", !/In week 2026-11-16/.test(bijlage));
check("zonder de optie blijft de weekclaim staan (Meta, LinkedIn, Microsoft ongewijzigd)", /In week 2026-11-16/.test(buildAppendixMarkdown(STAPPEN)));

console.log("\nDe tokentelling van de run");
// Tokens per stap uit monthly.json van de run; checkpoint C is het verschil met llm_usage (557.572).
const stappenTokens = [[1, 43278], [6, 0], [7, 333059], [8, 46374], [9, 13617], [10, 35689], [12, 51010], [13, 23555]].map(([stepNumber, tokensUsed]) => ({ stepNumber, tokensUsed, latencyMs: 1000 }));
const machine = [{ stepNumber: 71, tokensUsed: 166000, latencyMs: 500 }, { stepNumber: 72, tokensUsed: 167059, latencyMs: 500 }, { stepNumber: 201, tokensUsed: 10990, latencyMs: 300 }];
check("oud: 890.631 (7A en 7B dubbel)", [...stappenTokens, ...machine].reduce((s2, x) => s2 + x.tokensUsed, 0) === 890631);
check("nieuw: 557.572, gelijk aan llm_usage", runTotalen(stappenTokens, machine).tokens === 557572, String(runTotalen(stappenTokens, machine).tokens));
check("een geaccepteerde herstelpoging van stap 7 telt niet dubbel", runTotalen(stappenTokens, [...machine, { stepNumber: 7, tokensUsed: 5000, latencyMs: 700 }]).tokens === 557572);
check("maar haar duur telt wel", runTotalen(stappenTokens, [...machine, { stepNumber: 7, tokensUsed: 5000, latencyMs: 700 }]).latencyMs === 8 * 1000 + 300 + 700);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
