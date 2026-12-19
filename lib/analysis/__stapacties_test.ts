// Stap 13 kiest uit genummerde stapacties, en de eindlaag gooit geen actie meer weg (A4, GO3).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__stapacties_test.ts
//
// In de maandrun van 8 december kreeg stap 13 (het enige zware model) geen enkele stapactie en geen
// bevinding van stap 1 en 7, en moest hij acties "letterlijk" overnemen die hij niet zag. Hij schreef
// ze opnieuw, met eigen bedragen ("bespaart 608 plus 599,56 aan audience-spend", dubbel geteld).
// Daarna hield de eindlaag er vier over en verdween de rest. Op de stappen van die run
// (__fixtures__/maandrun-2026-11-gads-9990001234-stappen.json, geanonimiseerd).

import { readFileSync } from "node:fs";
import { nummerStapacties, nummerBevindingen, stapactieLijstVoorSynthese, idVooraan, lotRegelsPerStap } from "./stapacties";
import { aanbevelingenMetLot, aanbevelingenUitStapacties } from "./maand-aanbevelingen";
import { aanbevelingenMetBronstap, buildStructuredMonthlyOutput, stappenVoorOudeOpbouw, type ParsedStepOutput } from "./monthly-structured";
import { campagneStrategieen, keurActie } from "./actiepoort";
import { canonicalizeFindings, clusterFindings } from "./canonicalize";
import { enforceSopCoverage } from "./coverage-enforcer";
import { keurMaandrapport, nabewerkMaandrapport } from "./maandrapport";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); } else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}
const STAPPEN = JSON.parse(readFileSync(new URL("./__fixtures__/maandrun-2026-11-gads-9990001234-stappen.json", import.meta.url).pathname, "utf8")) as ParsedStepOutput[];
const CAMPAGNES = [
  "CP - Alfa Editions [TOF Exact Match] Top Locations 2025", "CP - Bravo USA [BOF] High Conv.", "CP - Delta USA [TOF Exact Match] 2025",
  "Shopping | Alfa - USA | Oct 2021", "Remarketing #2",
];
const ZONDER_DATA = [6];

console.log("\n1. De lijst voor stap 13");
const lijst = nummerStapacties(STAPPEN, ZONDER_DATA);
{
  const aantal = STAPPEN.filter((s) => s.stepNumber !== 13 && s.stepNumber !== 6).reduce((n, s) => n + s.actions.length, 0);
  check("elke actie van stap 1 t/m 12 met data heeft een id", lijst.length === aantal, `${lijst.length} van ${aantal}`);
  check("stap 6 (zonder data) levert niets", !lijst.some((a) => a.stap === 6));
  check("ids per stap: A10.1 en A10.2", lijst.some((a) => a.id === "A10.1") && lijst.some((a) => a.id === "A10.2"));
  check("stap 1 en 7 zitten erin (die zag stap 13 niet)", lijst.some((a) => a.stap === 1) && lijst.some((a) => a.stap === 7));
  const bevindingen = nummerBevindingen(STAPPEN, ZONDER_DATA);
  check("bevindingen van stap 1 en 7 met id", bevindingen.some((b) => b.id === "B1.1") && bevindingen.some((b) => b.id.startsWith("B7.")));
  const blok = stapactieLijstVoorSynthese(lijst, bevindingen);
  check("het blok noemt elk id", lijst.every((a) => blok.includes(`[${a.id}]`)));
  // Review fase A: stap 13 kreeg de lijst zonder het oordeel van de poort.
  const metOordeel = stapactieLijstVoorSynthese(lijst, [], (a) => (/tROAS/.test(a.handeling) ? { uitkomst: "weg", regel: "doel_bestaat_niet", reden: "Geen enkele actieve campagne heeft een doel-ROAS." } : /bodaanpassing met -25%/.test(a.handeling) ? { uitkomst: "voorwaarde", voorwaarde: "werkt als aanpassing van het doel." } : { uitkomst: "door" }));
  check("een geweigerde actie staat in de lijst als niet kiesbaar, met de reden", /\[A9\.2\][^\n]*\(NIET KIESBAAR: Geen enkele actieve campagne heeft een doel-ROAS\.\)/.test(metOordeel), metOordeel.split("\n").find((r) => r.includes("[A9.2]")));
  check("een actie met voorwaarde draagt die voorwaarde", /\[A10\.2\][^\n]*\(alleen met voorwaarde: werkt als aanpassing van het doel\.\)/.test(metOordeel));
  check("de route geeft stap 13 het oordeel van de poort mee", /stapactieLijstVoorSynthese\(stapactieLijst, nummerBevindingen\([^)]*\), \(actie\) => keurActie\(actie,/.test(readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8")));
  check("het blok legt het protocol uit", /id als eerste tekst van het veld "actie"/.test(blok) && /wordt geweigerd/.test(blok));
  check("geen stapacties: geen blok", stapactieLijstVoorSynthese([], []) === "");
  check("id vooraan herkend, ook zonder haken", idVooraan("[A10.2] Verlaag ...") === "A10.2" && idVooraan("A9.1: Pauzeer") === "A9.1" && idVooraan("Pauzeer A9.1") === null);
}

console.log("\n2. Stap 13 kiest met ids: de code neemt de stapactie letterlijk over");
{
  const a102 = lijst.find((a) => a.id === "A10.2")!;
  const a91 = lijst.find((a) => a.id === "A9.1")!;
  const stap13 = STAPPEN.find((s) => s.stepNumber === 13)!;
  const metIds: ParsedStepOutput = {
    ...stap13,
    actions: [
      { actie: "[A9.1] Pauzeer de ad group in Remarketing #2; bespaart 608 plus 599,56", campagne: "Remarketing #2", deadline: "direct", verwachte_impact: "Bespaart circa €1.207" },
      { actie: "[A99.1] Verhoog alles met 50%", campagne: null, deadline: "direct", verwachte_impact: "" },
      { actie: "[A10.2] mobiel lager", campagne: null, deadline: "deze_week", verwachte_impact: "" },
      { actie: "Zet de mobiele biedaanpassing op -50% bij alle campagnes", campagne: "CP - Alfa Editions [TOF Exact Match] Top Locations 2025", deadline: "direct", verwachte_impact: "" },
    ],
  };
  const stappen = STAPPEN.map((s) => (s.stepNumber === 13 ? metIds : s));
  const { aanbevelingen, loten } = aanbevelingenMetLot(stappen, { stappenZonderData: ZONDER_DATA, campagnes: CAMPAGNES, stapactieLijst: lijst, maxAanbevelingen: 4 });
  check("de gekozen A9.1 komt met de tekst van stap 9, niet die van stap 13", aanbevelingen.some((a) => a.bronstap === 9 && a.handeling.startsWith(a91.actie.split(" ").slice(0, 4).join(" "))), aanbevelingen.map((a) => `${a.bronstap}: ${a.handeling}`).join(" | "));
  check("de dubbele telling van stap 13 (608 plus 599,56) komt niet terug", !aanbevelingen.some((a) => /599,56|1\.207/.test(`${a.handeling} ${a.doel}`)));
  check("A10.2 komt met de tekst van stap 10", aanbevelingen.some((a) => a.bronstap === 10 && a.handeling.includes(a102.actie.slice(0, 30))));
  check("de volgorde van stap 13 telt: A9.1 vóór A10.2", aanbevelingen.findIndex((a) => a.bronstap === 9) < aanbevelingen.findIndex((a) => a.bronstap === 10));
  check("een onbekend id wordt geweigerd", loten.some((l) => l.id === "S13.2" && /geweigerd: A99\.1 staat niet in de lijst/.test(l.lot)));
  check("een actie van stap 13 zonder id wordt geen aanbeveling", !aanbevelingen.some((a) => /op -50% bij alle campagnes/.test(a.handeling)) && loten.some((l) => l.id === "S13.4" && /zonder id/.test(l.lot)));
  check("het lot van stap 13 zegt welke stapactie hij koos", loten.some((l) => l.id === "S13.1" && l.lot === "kiest A9.1"));
  check("elke stapactie heeft een lot (niets verdwijnt)", lijst.every((a) => loten.some((l) => l.id === a.id)), lijst.filter((a) => !loten.some((l) => l.id === a.id)).map((a) => a.id).join(", "));
  check("wat niet past, staat er als niet gekozen", loten.some((l) => /niet gekozen: de eindlaag houdt hooguit 4/.test(l.lot)));

  // Zonder ids (het model negeert het protocol): de oude volgorde, stap 13 voorop.
  const oud = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: ZONDER_DATA, campagnes: CAMPAGNES, stapactieLijst: lijst, maxAanbevelingen: 4 });
  const zonderLijst = aanbevelingenUitStapacties(STAPPEN, { stappenZonderData: ZONDER_DATA, campagnes: CAMPAGNES, maxAanbevelingen: 4 });
  check("zonder ids in stap 13: dezelfde uitkomst als zonder lijst", JSON.stringify(oud) === JSON.stringify(zonderLijst));
}

console.log("\n3. De bijlage: elke actie met zijn lot");
{
  const beschikbaar = { account: true, campaign: true, adgroup: true, competitor: true, search_term: true, creative: true, audience: true, device: true, geography: true, network: true, schedule: true, pmax_product_asset_groups: false, hypotheses_sprint_plan: true };
  const canoniek = canonicalizeFindings(STAPPEN.flatMap((s) => s.findings), beschikbaar);
  const clusters = clusterFindings(canoniek.findings);
  const basis = { parsedSteps: STAPPEN, findings: canoniek.findings, clusters, coverage: enforceSopCoverage(clusters, beschikbaar).coverage, conclusionText: "", weekdataPerEntiteit: false };
  const met = buildStructuredMonthlyOutput({ ...basis, stapacties: { stappenZonderData: ZONDER_DATA, campagnes: CAMPAGNES, stapactieLijst: lijst } });
  const zonder = buildStructuredMonthlyOutput({ ...basis });
  check("(zonder stapacties: geen actieoverzicht, de oude opbouw)", !/Acties van deze stap:/.test(zonder.appendix_markdown));
  check("met stapacties: per stap een actieoverzicht", /Acties van deze stap:/.test(met.appendix_markdown));
  const eersteWoorden = (t: string) => t.split(" ").slice(0, 5).join(" ");
  check("elke stapactie staat in de bijlage", lijst.every((a) => met.appendix_markdown.includes(eersteWoorden(a.actie))), lijst.filter((a) => !met.appendix_markdown.includes(eersteWoorden(a.actie))).map((a) => a.id).join(", "));
  check("de eindtekst draagt de bijlage", lijst.every((a) => met.deliverable_markdown.includes(eersteWoorden(a.actie))));
  // Review fase A: regel-ids en de werking van de pijplijn horen niet in een rapport voor de klant.
  check("geen ids, regel-ids of pijplijntaal in de bijlage", !/\[A\d+\.\d+\]|\bS13\.\d|actiepoort|eindlaag|doel_bestaat_niet|bodaanpassing_smart_bidding/.test(met.appendix_markdown), (met.appendix_markdown.match(/.*(?:\[A\d+\.\d+\]|S13\.|actiepoort|eindlaag).*/) ?? [""])[0]);
  check("de loten met id en regel blijven intern (actie_loten)", lijst.every((a) => met.actie_loten?.some((l) => l.id === a.id)) && zonder.actie_loten === undefined);
  // Review r11, punt 1: de eindaanbevelingen dragen hun bronstap niet; de uitvoer geeft hem ernaast, zodat kiesActies in de
  // route een reden uit de stap kan vinden. Zonder stapacties: geen veld (het opgeslagen formaat blijft gelijk).
  const bron = met.bronstap_per_aanbeveling ?? [];
  check("r11-1: met stapacties een bronstap per eindaanbeveling, in dezelfde volgorde", bron.length === met.final_sop.recommendations.length && bron.every((n) => n > 0) && zonder.bronstap_per_aanbeveling === undefined, JSON.stringify(bron));
  const gekoppeld = aanbevelingenMetBronstap(met.final_sop.recommendations, met.bronstap_per_aanbeveling);
  check("r11-1: aanbevelingenMetBronstap legt hem er weer naast (wat kiesActies krijgt)", gekoppeld.length === met.final_sop.recommendations.length && gekoppeld.every((a, i) => a.bronstap === bron[i] && a.handeling === met.final_sop.recommendations[i].handeling));
  check("r11-1: geen bronstap in de opgeslagen eindaanbevelingen zelf", met.final_sop.recommendations.every((r) => !("bronstap" in r)));
  const keur = (md: string) => keurMaandrapport(nabewerkMaandrapport(md, { targetsIngesteld: false, weekdataPerEntiteit: false }), { stappenZonderData: [{ nummer: 6, naam: "Product Performance" }], weekdataPerEntiteit: false, targetsIngesteld: false });
  const nieuw = keur(met.deliverable_markdown).filter((f) => !keur(zonder.deliverable_markdown).some((g) => g.slice(0, 3) === f.slice(0, 3)));
  check("het overzicht brengt geen nieuwe keuringsfout (K1, K3, K5, K7, K8, K10)", !nieuw.some((f) => /^K(1|3|5|7|8|10)\b/.test(f)), nieuw.join(" | "));
  const perStap = lotRegelsPerStap([
    { id: "A9.1", stap: 9, actie: "Pauzeer X", campagne: "X", lot: "aanbeveling 2" },
    { id: "A9.2", stap: 9, actie: "Verlaag tROAS", campagne: "Y", lot: "geweigerd door de actiepoort (doel_bestaat_niet): Y biedt op Max. conversies en heeft geen doel-ROAS." },
    { id: "A10.1", stap: 10, actie: "Mobiel -20%", campagne: null, lot: "niet gekozen: de eindlaag houdt hooguit 4 aanbevelingen" },
    { id: "S13.1", stap: 13, actie: "[A9.1] Pauzeer", campagne: null, lot: "kiest A9.1" },
  ]);
  check("een lotregel noemt actie, campagne en lot, zonder id", perStap.get(9)?.[0] === "- Pauzeer X (X): aanbeveling 2", perStap.get(9)?.[0]);
  check("een weigering in klanttaal, met de reden en zonder regel-id", perStap.get(9)?.[1] === "- Verlaag tROAS (Y): niet opgenomen: niet uitvoerbaar met de huidige biedstrategie (Y biedt op Max. conversies en heeft geen doel-ROAS)", perStap.get(9)?.[1]);
  check("niet gekozen: zonder 'eindlaag'", perStap.get(10)?.[0] === "- Mobiel -20%: niet opgenomen: valt buiten de prioriteiten van deze maand");
  check("de keuzes van stap 13 staan niet in de bijlage", !perStap.has(13));
}

console.log("\n3b. De oude opbouw (sop_recommendations en sop_tasks in de app) volgt dezelfde poort en hetzelfde protocol");
{
  // Review fase A: structured.recommendations en .tasks kwamen nog uit de ruwe stapacties, zonder
  // actiepoort. "Verlaag tROAS ..." (A9.2, in een account zonder doel-ROAS) stond zo als aanbeveling in de
  // app, en "[A10.1] ..." van stap 13 kwam er met het id vooraan bij, naast de stapactie zelf.
  const META = [
    { campaign_name: CAMPAGNES[0], campaign_type: "SEARCH", bidding_strategy: "MANUAL_CPC", bidding_strategy_target: 0, budget_amount: 65, serving_status: "SERVING" },
    { campaign_name: CAMPAGNES[1], campaign_type: "SEARCH", bidding_strategy: "TARGET_CPA", bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" },
    { campaign_name: CAMPAGNES[2], campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 85, serving_status: "SERVING" },
    { campaign_name: CAMPAGNES[3], campaign_type: "SHOPPING", bidding_strategy: "TARGET_SPEND", bidding_strategy_target: 0, budget_amount: 233, serving_status: "SERVING" },
    { campaign_name: CAMPAGNES[4], campaign_type: "DEMAND_GEN", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 20, serving_status: "SERVING" },
  ];
  const strategieen = campagneStrategieen(META, [], "2026-11");
  const keur = (a: { handeling: string; campagne: string | null; impact: string }) => keurActie(a, { campagnes: strategieen });
  // A9.2 uit de run, zonder "heralloceer" (dat woord hield de oude opbouw toevallig al tegen).
  const stappenBasis = STAPPEN.map((st) => (st.stepNumber === 9
    ? { ...st, actions: st.actions.map((a, i) => (i === 1 ? { ...a, actie: `Verlaag de tROAS van ${CAMPAGNES[2]} met 10% en verschuif het budget naar ${CAMPAGNES[0]}`, campagne: CAMPAGNES[2] } : a)) }
    : st));
  const lijst = nummerStapacties(stappenBasis, ZONDER_DATA);
  const a92 = lijst.find((a) => a.id === "A9.2")!;
  const a101 = lijst.find((a) => a.id === "A10.1")!;
  check("(A9.2 is de tROAS-actie en de poort weigert hem)", /tROAS/.test(a92.actie) && keur({ handeling: a92.actie, campagne: a92.campagne, impact: a92.verwachte_impact }).uitkomst === "weg");
  const stap13 = STAPPEN.find((st) => st.stepNumber === 13)!;
  const metIds: ParsedStepOutput = {
    ...stap13,
    actions: [
      { actie: "[A9.2] Verlaag de tROAS van Delta", campagne: null, deadline: "direct", verwachte_impact: "" },
      { actie: "[A10.1] Mobiel -35% op Alfa", campagne: CAMPAGNES[0], deadline: "direct", verwachte_impact: "" },
    ],
  };
  const stappen = stappenBasis.map((st) => (st.stepNumber === 13 ? metIds : st));
  const oud = stappenVoorOudeOpbouw(stappen, { stappenZonderData: ZONDER_DATA, stapactieLijst: lijst, keurActie: keur });
  const alleActies = oud.flatMap((st) => st.actions.map((a) => a.actie));
  check("geen enkele actie met een id vooraan", !alleActies.some((a) => /^\s*\[?A\d+\.\d+/.test(a)), alleActies.filter((a) => /^\s*\[?A\d/.test(a)).join(" | "));
  check("de geweigerde tROAS-actie is weg, ook als stap 13 hem koos", !alleActies.some((a) => /tROAS/.test(a)));
  check("A10.1 staat er één keer, met de tekst van stap 10", alleActies.filter((a) => a === a101.actie).length === 1 && oud.find((st) => st.stepNumber === 13)?.actions[0]?.actie === a101.actie);
  check("stap 6 (zonder data) levert niets", !oud.some((st) => st.stepNumber === 6));

  const beschikbaar = { account: true, campaign: true, adgroup: true, competitor: true, search_term: true, creative: true, audience: true, device: true, geography: true, network: true, schedule: true, pmax_product_asset_groups: false, hypotheses_sprint_plan: true };
  const canoniek = canonicalizeFindings(stappen.flatMap((st) => st.findings), beschikbaar);
  const clusters = clusterFindings(canoniek.findings);
  const uit = buildStructuredMonthlyOutput({ parsedSteps: stappen, findings: canoniek.findings, clusters, coverage: enforceSopCoverage(clusters, beschikbaar).coverage, conclusionText: "", weekdataPerEntiteit: false, stapacties: { stappenZonderData: ZONDER_DATA, campagnes: CAMPAGNES, stapactieLijst: lijst, keurActie: keur } });
  const opgeslagen = JSON.stringify([uit.recommendations, uit.tasks]);
  check("structured.recommendations en .tasks noemen de geweigerde tROAS-actie niet", !/tROAS/.test(opgeslagen));
  check("structured.recommendations en .tasks dragen geen id-voorvoegsel", !/\[A\d+\.\d+\]/.test(opgeslagen));
  check("(er zijn wel aanbevelingen)", uit.recommendations.length > 0);
  // Met A9.2 geweigerd schoof "Evalueer ad schedule en pacing ..." (A7.2) door naar de aanbevelingen, en
  // dan gooide de kwaliteitspoort van de eindlaag ("Task 6 is an evaluation placeholder") de run om.
  check("een evaluatie zonder handeling wordt geen aanbeveling (de eindlaag gooit niet)", !uit.final_sop.recommendations.some((r) => /^Evalueer/i.test(r.handeling)) && /Evalueer ad schedule[^\n]*niet opgenomen: een evaluatie, geen handeling/.test(uit.appendix_markdown) && uit.actie_loten?.find((l) => l.id === "A7.2")?.lot === "geen aanbeveling: een evaluatie zonder handeling");
  // Aangevuld: met het id-protocol koos stap 13 er twee (waarvan de poort er één weigert); de rest is
  // aangevuld en staat zo in het lot.
  const aangevuld = uit.actie_loten?.filter((l) => /aangevuld, niet gekozen door de synthese/.test(l.lot)) ?? [];
  check("een aanbeveling die stap 13 niet koos, staat als aangevuld", aangevuld.length > 0 && !aangevuld.some((l) => l.id === "A10.1"), JSON.stringify(uit.actie_loten?.map((l) => `${l.id}: ${l.lot}`)));
}

console.log("\n4. Bedrading in de maandroute");
{
  const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
  check("stap 13 krijgt de genummerde lijst", /const stapactieLijst = nummerStapacties\(parsedSteps, stappenZonderDataVoorSynthese\)/.test(route) && /\$\{stapactieBlok \? `\\n\$\{stapactieBlok\}\\n` : ""\}/.test(route));
  check("de eindlaag krijgt dezelfde lijst", /stapactieLijst,\n\s*keurActie:/.test(route));
  const v2 = readFileSync(new URL("../prompts/monthly-v2.ts", import.meta.url).pathname, "utf8");
  check("de instructie van stap 13 vraagt het id vooraan", /elk beginnend met het id: "\[A10\.1\] \.\.\."/.test(v2) && !/Verzamel alle "actions" uit de 13 step outputs/.test(v2));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
