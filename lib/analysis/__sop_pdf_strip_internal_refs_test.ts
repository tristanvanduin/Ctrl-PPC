// Regressietests voor de PDF-template-optimalisaties (sop-pdf-renderer.ts), 19-20 augustus 2026:
// - stripInternalRefs(): interne stap-/taaknummering ("Steps 1, 6, 7, 13", "uit stap 12") hoort
//   niet in een klant-PDF -- dat is werkbenaming van de AI-pijplijn.
// - findConcreteEvidence()/formatEvidenceValue(): koppelt een taak aan de meest ernstige finding
//   op dezelfde entiteit voor een echt cijfer op de taakkaart, i.p.v. alleen de abstracte
//   beslisregel te herhalen -- zonder een cijfer te verzinnen als er geen match is.
// - parseCoverageLine(): parseert een coverage-appendix-regel terug naar velden voor de
//   2-koloms data-dekkingsgrid i.p.v. een lopend tekstblok.
// Draaien: npx tsx lib/analysis/__sop_pdf_strip_internal_refs_test.ts

import { groepeerInhoudPerStap, stripInternalRefs, replaceRawClientId, findConcreteEvidence, formatEvidenceValue, parseCoverageLine, type SopFinding } from "./sop-pdf-renderer";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

function finding(overrides: Partial<SopFinding>): SopFinding {
  return {
    title: "t", description: "d", severity: "medium", insight_type: "performance",
    affected_entity: "Campagne: GRT | Search | NL", affected_entity_type: "campaign",
    metric: "CPA", current_value: 100, previous_value: null, change_pct: null,
    action_required: true,
    ...overrides,
  };
}

console.log("1. 'uit stap N, M' wordt verwijderd zonder een weeswoord of dubbele punt achter te laten");
{
  const out = stripInternalRefs("account: gedekt (4 signalen uit stap 1, 6, 7, 13). Account- of doelstellingsanalyse.");
  check("geen 'stap' meer in de tekst", !/stap/i.test(out), out);
  check("geen dubbele spatie of losstaand 'uit' vlak voor de punt", !/\buit\)?\./i.test(out), out);
  check("leest nog grammaticaal correct", out === "account: gedekt (4 signalen). Account- of doelstellingsanalyse.", out);
}

console.log("\n1b. Een kop die met 'Stap N: ' begint verliest nummer EN dubbele punt in één keer");
{
  const out = stripInternalRefs("Stap 1: Account Health Check & Tracking");
  check("geen 'Stap' meer", !/stap/i.test(out), out);
  check("geen hangende dubbele punt vooraan", !out.startsWith(":"), out);
  check("titel blijft intact", out === "Account Health Check & Tracking", out);
}

console.log("\n1c. replaceRawClientId() vervangt de ruwe clientId door de leesbare klantnaam");
{
  check("prefix-vorm", replaceRawClientId("demo-greentech Account blijft relatief gezond.", "demo-greentech", "GreenTech") === "GreenTech Account blijft relatief gezond.");
  check("na een dubbele punt", replaceRawClientId("Account: demo-greentech wordt te duur.", "demo-greentech", "GreenTech") === "Account: GreenTech wordt te duur.");
  check("geen valse match op een substring", replaceRawClientId("demo-greentech2 blijft ongemoeid.", "demo-greentech", "GreenTech") === "demo-greentech2 blijft ongemoeid.");
  check("clientId gelijk aan clientName: geen wijziging nodig", replaceRawClientId("GreenTech is gezond.", "GreenTech", "GreenTech") === "GreenTech is gezond.");
  check("lege clientName laat de tekst met rust (geen kapotte substitutie)", replaceRawClientId("demo-greentech is gezond.", "demo-greentech", "") === "demo-greentech is gezond.");
}

console.log("\n2. 'Steps X, Y' en 'Tasks X, Y' (Engelse operatingDetail-vorm) worden verwijderd");
{
  const out = stripInternalRefs("R1 validation: Valideer de oorzaak | Tasks 1, 2 | Steps 1, 6, 7, 13");
  check("geen 'Steps' meer", !/steps?\s+\d/i.test(out), out);
  check("geen 'Tasks' meer", !/tasks?\s+\d/i.test(out), out);
}

console.log("\n3. Een losstaande '(stap N)' laat geen lege haakjes achter");
{
  const out = stripInternalRefs("Campagne combineert een hoge CPA (stap 12).");
  check("geen lege haakjes", !/\(\s*\)/.test(out), out);
  check("geen 'stap' meer", !/stap/i.test(out), out);
}

console.log("\n4. Tekst zonder stap-/taakverwijzingen blijft ongewijzigd (geen overijverige scrub)");
{
  const input = "Campagne: GRT | Search | NL mist vraag door budgetbeperking.";
  check("ongewijzigd", stripInternalRefs(input) === input, stripInternalRefs(input));
}

console.log("\n5. findConcreteEvidence() vindt de meest ernstige finding op dezelfde entiteit");
{
  const findings = [
    finding({ affected_entity: "Campagne: GRT | Search | NL", metric: "Search IS", current_value: 28, severity: "high" }),
    finding({ affected_entity: "Campagne: GRT | Search | NL", metric: "Spend", current_value: 550, severity: "critical" }),
    finding({ affected_entity: "Campagne: GRA | Search | US", metric: "CPA", current_value: 999, severity: "critical" }),
  ];
  const match = findConcreteEvidence({ object: "GRT | Search | NL", meet_via: "Search Lost IS (Budget)" }, findings);
  check("match gevonden", match !== null);
  check("kiest de kritieke finding op dezelfde entiteit, niet het andere account", match?.metric === "Spend" && match?.current_value === 550, JSON.stringify(match));
}

console.log("\n6. findConcreteEvidence() verzint niets als er geen entiteit-match is");
{
  const findings = [finding({ affected_entity: "Campagne: Onbekend", metric: "CPA", current_value: 1 })];
  const match = findConcreteEvidence({ object: "GRT | Search | NL", meet_via: "CPA" }, findings);
  check("geen match, geen fabricage", match === null);
}

console.log("\n7. formatEvidenceValue() geeft alleen een eenheid bij ondubbelzinnige metrics");
{
  check("Spend krijgt euro", formatEvidenceValue("Spend", 550) === "€550");
  check("ROAS krijgt x-suffix", formatEvidenceValue("ROAS", 3.85) === "3.85x");
  check("Search Lost IS krijgt GEEN verzonnen eenheid (schaal is inconsistent in de brondata)", formatEvidenceValue("Search Lost IS (Budget)", 28) === "28");
}

console.log("\n8. parseCoverageLine() parseert een coverage-appendix-regel naar velden");
{
  const row = parseCoverageLine("- campaign: gedekt (8 signalen uit stap 1, 2, 4, 7). Campagneperformance en portfolio-allocatie.");
  check("dimension geparsed", row?.dimension === "campaign", JSON.stringify(row));
  check("statusLabel geparsed", row?.statusLabel === "gedekt", JSON.stringify(row));
  check("detail bevat het signaalaantal", Boolean(row?.detail.includes("8 signalen")), JSON.stringify(row));
  check("note geparsed", row?.note === "Campagneperformance en portfolio-allocatie.", JSON.stringify(row));

  const noMatch = parseCoverageLine("Geen bullet-regel, dus geen match.");
  check("niet-matchende regel geeft null", noMatch === null);
}

console.log("9. groepeerInhoudPerStap: een pagina per stap, onderdelen erbij (meta/linkedin_biweekly 12-13 pagina's)");
{
  const sec = (heading: string, content = "tekst van meer dan tien tekens") => ({ heading, content });
  // Zoals parseMarkdownSections(..., { legeKoppenBewaren: true }) Meta-biweekly teruggeeft: de
  // route zet "## Stap 4", het model herhaalt "# Stap 4: ..." en schrijft ## onderdelen, en de
  // conclusie is een lege "# Eindconclusie" met ## onderdelen.
  const paginas = groepeerInhoudPerStap([
    sec("Stap 1: Account Performance"),
    sec("Stap 2: Campagne Performance"),
    sec("Stap 4: Frequency & Verzadiging", ""),
    sec("Stap 4: Frequency & Verzadiging, demo-greentech (Meta Ads)", "Status: OP SCHEMA op volume."),
    sec("Beschikbaarheid frequency-data"),
    sec("Indirecte verzadigingssignalen"),
    sec("Eindconclusie", ""),
    sec("Beoordeling hypotheses"),
    sec("Maandprognose"),
    sec("Leeg onderdeel", ""),
  ]);
  check("vier pagina's: stap 1, stap 2, stap 4, conclusie", paginas.length === 4, JSON.stringify(paginas.map((p) => p.map((s) => s.heading))));
  check("stap 4 als een kop, die van het model (zegt meer), met zijn tekst", paginas[2]?.[0]?.heading === "Stap 4: Frequency & Verzadiging, demo-greentech (Meta Ads)" && paginas[2]?.[0]?.content === "Status: OP SCHEMA op volume.");
  check("de onderdelen van stap 4 op dezelfde pagina", paginas[2]?.length === 3);
  check("de conclusie op een eigen pagina, met kop", paginas[3]?.[0]?.heading === "Eindconclusie" && paginas[3]?.length === 3);
  check("een leeg onderdeel valt weg", !paginas.flat().some((s) => s.heading === "Leeg onderdeel"));

  const zonderStap = groepeerInhoudPerStap([sec("Samenvatting"), sec("Acties"), sec("Leeg", "")]);
  check("zonder stapkop: het oude gedrag, een pagina per sectie", zonderStap.length === 2 && zonderStap.every((p) => p.length === 1));

  const weekly = groepeerInhoudPerStap([sec("Stap 3: Budget"), sec("Spend WoW"), sec("Weekoverzicht", ""), sec("ACTIES DEZE WEEK")]);
  check("weekoverzicht begint een pagina", weekly.length === 2 && weekly[1][0].heading === "Weekoverzicht");

  // Review 6 december: samenvoegen alleen direct onder een lege routekop.
  const volgorde = groepeerInhoudPerStap([sec("Stap 4: Frequency", ""), sec("Datakanttekeningen"), sec("Stap 4: Frequency, demo (Meta)", "hoofdtekst van het model")]);
  check("modelkop na een onderdeel: blijft een onderdeel, volgorde als in de bron", volgorde.length === 1 && volgorde[0].map((s) => s.heading).join("|") === "Stap 4: Frequency|Datakanttekeningen|Stap 4: Frequency, demo (Meta)", JSON.stringify(volgorde));
  const kort = groepeerInhoudPerStap([sec("Stap 4: Frequency", "Zie onder."), sec("Stap 4: Frequency, demo (Meta)", "hoofdtekst van het model")]);
  check("korte routetekst wordt niet overschreven", kort.flat().some((s) => s.content === "Zie onder.") && kort.flat().some((s) => s.content === "hoofdtekst van het model"));
  const anderekop = groepeerInhoudPerStap([sec("Stap 3: Budget", ""), sec("Stap 3: Iets anders", "tekst van het model hier")]);
  check("modelkop die niet met de routekop begint: routekop blijft", anderekop[0]?.[0]?.heading === "Stap 3: Budget");
  const conclusieStap = groepeerInhoudPerStap([sec("Stap 2: Campagnes"), sec("Conclusie stap 2"), sec("Details per campagne"), sec("Stap 3: Budget")]);
  check("'Conclusie stap 2' blijft onder stap 2", conclusieStap.length === 2 && conclusieStap[0].length === 3);
  const oudWeek = groepeerInhoudPerStap([sec("Stap 3: Budget"), sec("Spend WoW"), sec("ACTIES DEZE WEEK")]);
  check("'ACTIES DEZE WEEK' na een genummerde stap: eigen pagina", oudWeek.length === 2 && oudWeek[1][0].heading === "ACTIES DEZE WEEK");
  const nieuwWeek = groepeerInhoudPerStap([sec("Stap 3: Budget"), sec("Weekoverzicht", ""), sec("Samenvatting stap 1 en 2"), sec("ACTIES DEZE WEEK")]);
  check("onder het weekoverzicht lopen samenvatting en acties door", nieuwWeek.length === 2 && nieuwWeek[1].length === 3);

  const tweeStappen = groepeerInhoudPerStap([sec("Stap 1: A"), sec("Stap 2: B", ""), sec("Stap 3: C")]);
  check("een lege stap zonder onderdelen valt weg", tweeStappen.length === 2);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
