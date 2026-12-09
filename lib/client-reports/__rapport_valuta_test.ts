// De PDF's in de valuta van de klant: het klantrapport (pdf-renderer.ts) en de analyse-PDF
// (sop-pdf-renderer.ts). Alleen de elementboom, niets gerenderd. Draaien:
// tsx --tsconfig ./tsconfig.json lib/client-reports/__rapport_valuta_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// Beide PDF's zetten een vast euroteken voor elk bedrag (pdf-renderer.ts fmt: "€", de verdeling
// per kanaal via formatCurrency, sop-pdf-renderer.ts formatEvidenceValue en de marktmediaan van God
// View). Voor Meubelvoorbeeld.com (USD, 8 december 2026) stond zo elk bedrag in euro. Eisen: een
// USD-klant krijgt nergens een €; een rapport zonder valuta (alles van voor 8 december) en een
// euroklant (de demo) tekenen exact wat ze tekenden.

import { bouwRapportDocument } from "./pdf-renderer";
import { pdfPropsUitRapport, STANDAARD_OPBOUW } from "./rapport-opbouw";
import { fixture, paginaVingerafdrukken } from "./__rapport_pdf_hulp";
import { bouwSopDocument, type SopFinding, type SopPdfProps } from "../analysis/sop-pdf-renderer";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

/** Alle tekst in een elementboom (children en props die tekst zijn). */
function teksten(knoop: unknown, uit: string[] = []): string[] {
  if (typeof knoop === "string") { uit.push(knoop); return uit; }
  if (typeof knoop === "number") { uit.push(String(knoop)); return uit; }
  if (Array.isArray(knoop)) { knoop.forEach((k) => teksten(k, uit)); return uit; }
  if (knoop && typeof knoop === "object") {
    const o = knoop as { props?: Record<string, unknown> };
    if (o.props) for (const [k, v] of Object.entries(o.props)) if (k !== "src" && k !== "style") teksten(v, uit);
  }
  return uit;
}
const metEuro = (t: string[]) => t.filter((x) => x.includes("€"));

console.log("1. Het klantrapport (demo-rapport van oktober 2026 als vorm)");
{
  const demo = fixture("demo");
  const basis = bouwRapportDocument(demo);
  check("(controle) het rapport zonder valuta heeft eurobedragen", metEuro(teksten(basis)).length > 5, String(metEuro(teksten(basis)).length));
  check("EUR: exact dezelfde pagina's als zonder valuta (de golden blijft)",
    JSON.stringify(paginaVingerafdrukken(bouwRapportDocument({ ...demo, valuta: "EUR" }))) === JSON.stringify(paginaVingerafdrukken(basis)));

  const usd = teksten(bouwRapportDocument({ ...demo, valuta: "USD" }));
  check("USD: nergens een €", metEuro(usd).length === 0, metEuro(usd).slice(0, 3).join(" | "));
  check("USD: de kerncijfers in dollars", usd.some((t) => /^US\$\d/.test(t)), usd.filter((t) => t.includes("US$")).slice(0, 3).join(" | "));
  check("USD: dezelfde pagina's (alleen de tekst verschilt)", paginaVingerafdrukken(bouwRapportDocument({ ...demo, valuta: "USD" })).length === paginaVingerafdrukken(basis).length);

  const onbekend = teksten(bouwRapportDocument({ ...demo, valuta: null }));
  check("onbekend: geen € en geen $", onbekend.every((t) => !/[€$]/.test(t)), onbekend.filter((t) => /[€$]/.test(t)).slice(0, 3).join(" | "));

  const metOpbouw = teksten(bouwRapportDocument({ ...fixture("combi"), valuta: "USD", opbouw: { ...STANDAARD_OPBOUW, takken: [...STANDAARD_OPBOUW.takken, "verdeling"] } }));
  check("USD met kanalen, landen en de verdeling per kanaal (formatCurrency): nergens een €", metEuro(metOpbouw).length === 0, metEuro(metOpbouw).slice(0, 3).join(" | "));
}

console.log("2. Het opgeslagen rapport draagt de valuta naar de PDF");
{
  const basis = { rapportTitel: "R", clientName: "Meubelvoorbeeld.com", reportMonth: 11, reportYear: 2026, generatedAt: "2026-12-08", brandLogoUrl: undefined, clientLogoUrl: undefined, opbouw: STANDAARD_OPBOUW };
  const oud = pdfPropsUitRapport({ ...basis, rd: { kpiCards: [], metricSections: [] } });
  check("een rapport van voor 8 december (geen valuta): geen valuta-veld, dus euro zoals het gemaakt is", !("valuta" in oud));
  check("een nieuw rapport in USD: valuta USD", pdfPropsUitRapport({ ...basis, rd: { kpiCards: [], metricSections: [], valuta: "USD" } }).valuta === "USD");
  check("een nieuw rapport met onbekende valuta: null, geen EUR", pdfPropsUitRapport({ ...basis, rd: { kpiCards: [], metricSections: [], valuta: null } }).valuta === null);
}

console.log("3. De analyse-PDF (sop-pdf-renderer.ts)");
{
  const bevinding: SopFinding = {
    title: "Remarketing zonder conversies", description: "Demand Gen remarketingcampagne verbrandde €608.37 zonder een enkele conversie.",
    severity: "high", insight_type: "waste", affected_entity: "Remarketing #2", affected_entity_type: "campaign",
    metric: "Spend", current_value: 608, previous_value: 1486, change_pct: -59.1, action_required: true,
  };
  const props: SopPdfProps = {
    clientName: "Meubelvoorbeeld.com", clientId: "gads-9990001234", sopType: "monthly",
    analysisDate: "2026-12-08", periodStart: "2025-11-01", periodEnd: "2026-11-30",
    fullOutput: "## Samenvatting\nDe accountbrede AOV kelderde met 96.2% van €1255.93 naar €47.91 bij stabiele conversies.\n\n## Stap 9\nremarketing doelgroepen verspillen €1.573 zonder conversies.",
    findings: [bevinding],
    tasks: [{ title: "Pauzeer Remarketing #2", object: "Remarketing #2", meet_via: "Spend", action: "Pauzeer", owner: "PPC", priority: "high", deadline: "2026-12-15" } as never],
    finalSop: {
      primary_thread: "Meetbreuk in conversiewaarde", root_cause: "AOV van €1.255 naar €48",
      supporting_evidence: ["US: conversiewaarde implodeerde van €87.691,60 naar €3.860,86"],
      what_is_not_the_problem: ["Het budget: €28.758,10 spend, +1,9% MoM"],
      recommendations: [], tasks: [], qa_self_check: {} as never, markdown: "",
    },
    marketBenchmark: { available: true, segmentLabel: "Meubels", channel: "google_ads", accountsCount: 12, bureausCount: 4, medianCpa: 20, medianRoas: 3.1, testMode: false },
  };
  const zonder = teksten(bouwSopDocument(props));
  check("(controle) zonder valuta: eurobedragen en de marktmediaan in euro", zonder.some((t) => t.includes("€87.691,60")) && zonder.some((t) => t.includes("Mediane CPA in dit segment: €20.00")));
  check("EUR: dezelfde tekst als zonder valuta", JSON.stringify(teksten(bouwSopDocument({ ...props, valuta: "EUR" }))) === JSON.stringify(zonder));
  const usd = teksten(bouwSopDocument({ ...props, valuta: "USD" }));
  check("USD: nergens een €", metEuro(usd).length === 0, metEuro(usd).slice(0, 3).join(" | "));
  check("USD: de bedragen in dollars", usd.some((t) => t.includes("US$87.691,60")), usd.filter((t) => t.includes("US$")).slice(0, 3).join(" | "));
  check("USD: de marktmediaan in euro weggelaten, met de reden", usd.some((t) => t.includes("Mediane CPA weggelaten")) && !usd.some((t) => /Mediane CPA in dit segment/.test(t)));
  const onbekend = teksten(bouwSopDocument({ ...props, valuta: null }));
  check("onbekend: geen € en geen $", onbekend.every((t) => !/[€$]/.test(t)), onbekend.filter((t) => /[€$]/.test(t)).slice(0, 3).join(" | "));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
process.exit(failed > 0 ? 1 : 0);
