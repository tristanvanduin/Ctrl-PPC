// Fase 6, eis 2: zonder eigen indeling tekent de PDF exact wat hij vóór fase 6 tekende.
// Draaien: tsx --tsconfig ./tsconfig.json lib/client-reports/__rapport_pdf_golden_test.ts
//
// De golden (__rapport_pdf_golden.json) is gemaakt met de OUDE renderer van 508fa55, vóór elke
// wijziging aan pdf-renderer.ts, op drie vastgelegde rapporten:
//   demo    client_reports 67719a26 (demo-greentech, oktober 2026): 5 metriekpagina's, 4 kanalen, geen
//           landen. 33 PDF-pagina's: omslag, samenvatting (die op een tweede pagina doorloopt, alleen de
//           voet; dat deed de oude renderer ook), 5 metriek, acties, 4 x (scheiding, samenvatting, 4).
//   landen  synthetisch: 2 landen, geen kanalen, een bovenste metriekpagina zonder kop (valt weg). 18.
//   combi   de demo met de landen erbij: kanalen VÓÓR landen, zoals een echte klant met beide. 45.
// Per rapport de tekst per pagina (pdf-parse, zoals scripts/check-pdf-kwaliteit.mjs) en per
// paginaelement een vingerafdruk van de elementboom (stijl, afbeeldingen, volgorde; ook met logo's).
//
// Nadraaien (de hoofdsessie of een reviewer), in de repo:
//   git show 508fa55:lib/client-reports/pdf-renderer.ts > lib/client-reports/__oud_doc_tijdelijk.ts
//   printf '\nexport { Doc as oudeDoc };\n' >> lib/client-reports/__oud_doc_tijdelijk.ts
//   en dan dit script met het tsx-binary (tsx --tsconfig ./tsconfig.json <script>):
//     import { writeFileSync } from "node:fs"; import { join } from "node:path";
//     const repo = process.cwd();
//     const oud = await import(join(repo, "lib/client-reports/__oud_doc_tijdelijk.ts"));
//     const hulp = await import(join(repo, "lib/client-reports/__rapport_pdf_hulp.ts"));
//     const uit = { gemaaktMet: "508fa55 lib/client-reports/pdf-renderer.ts (oude Doc), <datum>" };
//     for (const naam of hulp.FIXTURES) {
//       const props = hulp.fixture(naam);
//       uit[naam] = {
//         paginas: await hulp.tekstPerPagina(await oud.renderReportPdf(props)),
//         bomen: hulp.paginaVingerafdrukken(oud.oudeDoc(props)),
//         bomenMetLogos: hulp.paginaVingerafdrukken(oud.oudeDoc({ ...props, brandLogoUrl: "data:merk", clientLogoUrl: "data:klant" })),
//       };
//     }
//     writeFileSync(join(repo, "lib/client-reports/__rapport_pdf_golden.json"), JSON.stringify(uit, null, 1) + "\n");
//   en daarna __oud_doc_tijdelijk.ts weer weg. Een git diff op de golden hoort dan leeg te zijn.
//
// Apart van __rapport_opbouw_test.ts omdat dit de enige test is die echt PDF's rendert (gemeten op
// 7 december 2026: ongeveer 5 s voor het hele bestand; run-tests.mjs stopt een bestand na 120 s).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { bouwRapportDocument, renderReportPdf } from "./pdf-renderer";
import { STANDAARD_OPBOUW, bouwOpbouw, kiesRapportIndeling, rapportInTaal, type ReportPdfProps } from "./rapport-opbouw";
import { FIXTURES, fixture, paginaVingerafdrukken, tekstPerPagina } from "./__rapport_pdf_hulp";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

interface Golden { gemaaktMet: string; [naam: string]: unknown }
const golden = JSON.parse(readFileSync(join(__dirname, "__rapport_pdf_golden.json"), "utf8")) as Golden;
const gold = (naam: string) => golden[naam] as { paginas: string[]; bomen: string[]; bomenMetLogos: string[] };

function eersteVerschil(a: readonly string[], b: readonly string[]): string {
  if (a.length !== b.length) return `${a.length} tegen ${b.length} pagina's`;
  const i = a.findIndex((x, j) => x !== b[j]);
  return i < 0 ? "" : `pagina ${i + 1}: ${JSON.stringify(a[i]).slice(0, 160)} tegen ${JSON.stringify(b[i]).slice(0, 160)}`;
}

async function main(): Promise<void> {
  const start = Date.now();
  check("de golden is met de oude renderer gemaakt", /^508fa55 lib\/client-reports\/pdf-renderer\.ts \(oude Doc\)/.test(golden.gemaaktMet), golden.gemaaktMet);
  check("de demo-golden heeft 33 pagina's, de landen 18, de combinatie 45",
    gold("demo").paginas.length === 33 && gold("landen").paginas.length === 18 && gold("combi").paginas.length === 45);

  for (const naam of FIXTURES) {
    const props = fixture(naam);
    console.log(`${naam}: de standaard is gelijk aan de oude renderer`);
    const g = gold(naam);
    const zonder = await tekstPerPagina(await renderReportPdf(props));
    check(`${naam}: tekst per pagina, zonder opbouw`, JSON.stringify(zonder) === JSON.stringify(g.paginas), eersteVerschil(zonder, g.paginas));
    const met = await tekstPerPagina(await renderReportPdf({ ...props, opbouw: STANDAARD_OPBOUW }));
    check(`${naam}: tekst per pagina, met STANDAARD_OPBOUW`, JSON.stringify(met) === JSON.stringify(g.paginas), eersteVerschil(met, g.paginas));
    const bomen = paginaVingerafdrukken(bouwRapportDocument(props));
    check(`${naam}: de elementboom per pagina`, JSON.stringify(bomen) === JSON.stringify(g.bomen), eersteVerschil(bomen, g.bomen));
    const logos = paginaVingerafdrukken(bouwRapportDocument({ ...props, brandLogoUrl: "data:merk", clientLogoUrl: "data:klant" }));
    check(`${naam}: de elementboom per pagina, met logo's`, JSON.stringify(logos) === JSON.stringify(g.bomenMetLogos), eersteVerschil(logos, g.bomenMetLogos));

    // De keten zoals de route hem doorloopt, voor een klant zonder keuze en zonder bureaustandaard.
    const gekozen = kiesRapportIndeling({ keuze: null, bureau: null, licentie: "growth" });
    const { opbouw } = bouwOpbouw({ indeling: gekozen.indeling, taal: "omzet", rapport: rapportInTaal(props, "omzet"), eigenVolgorde: gekozen.eigenVolgorde });
    const viaKeten = paginaVingerafdrukken(bouwRapportDocument({ ...props, opbouw }));
    check(`${naam}: via kiesRapportIndeling en bouwOpbouw (productstandaard) dezelfde boom`, JSON.stringify(viaKeten) === JSON.stringify(g.bomen), eersteVerschil(viaKeten, g.bomen));
  }

  console.log("een leads-PDF");
  {
    const demo = fixture("demo");
    const tekst = (await tekstPerPagina(await renderReportPdf({ ...demo, opbouw: { takken: ["samenvatting", "maandverloop", "acties", "kanalen"], taal: "leads" } } as ReportPdfProps))).join("\n");
    // De labels staan gespatieerd in de tekst ("L E A D S"); de tegels en bullets gewoon.
    check("de leads-PDF noemt Leads en CPL", /\bLeads\b/.test(tekst) && /\bCPL\b/.test(tekst));
    // Op deze vastgelegde modeltekst komen ROAS en Omzet alleen in tegels en omzetpagina's voor.
    check("de leads-PDF heeft geen ROAS, geen Omzet en geen omzetpagina", !/\bROAS\b/.test(tekst) && !/\bOmzet\b/.test(tekst) && !/O M Z E T/.test(tekst), tekst.match(/.{0,40}(ROAS|Omzet|O M Z E T).{0,40}/)?.[0] ?? "");
  }

  console.log(`(duur ${Date.now() - start} ms)`);
}

main().catch((e) => check("draait", false, String(e))).finally(() => {
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
});
