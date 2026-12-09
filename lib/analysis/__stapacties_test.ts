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
import { buildStructuredMonthlyOutput, type ParsedStepOutput } from "./monthly-structured";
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
  check("elke stapactie staat in de bijlage met zijn id", lijst.every((a) => met.appendix_markdown.includes(`[${a.id}]`)), lijst.filter((a) => !met.appendix_markdown.includes(`[${a.id}]`)).map((a) => a.id).join(", "));
  check("de eindtekst draagt de bijlage", lijst.every((a) => met.deliverable_markdown.includes(`[${a.id}]`)));
  const keur = (md: string) => keurMaandrapport(nabewerkMaandrapport(md, { targetsIngesteld: false, weekdataPerEntiteit: false }), { stappenZonderData: [{ nummer: 6, naam: "Product Performance" }], weekdataPerEntiteit: false, targetsIngesteld: false });
  const nieuw = keur(met.deliverable_markdown).filter((f) => !keur(zonder.deliverable_markdown).some((g) => g.slice(0, 3) === f.slice(0, 3)));
  check("het overzicht brengt geen nieuwe keuringsfout (K1, K3, K5, K7, K8, K10)", !nieuw.some((f) => /^K(1|3|5|7|8|10)\b/.test(f)), nieuw.join(" | "));
  const perStap = lotRegelsPerStap([{ id: "A9.1", stap: 9, actie: "Pauzeer X", campagne: "X", lot: "aanbeveling 2" }]);
  check("een lotregel noemt id, actie, campagne en lot", perStap.get(9)?.[0] === "- [A9.1] Pauzeer X (X): aanbeveling 2");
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
