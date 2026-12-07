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
// 7 december 2026: ongeveer 14 s CPU voor het hele bestand; de white-label-gevallen G3, G4 en G5 renderen
// elk één keer echt, alleen op de demo; run-tests.mjs stopt een bestand na 120 s).

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Image } from "@react-pdf/renderer";
import { FakeSupabase } from "../decision/__fake_supabase";
import { vergeetTabelstand } from "../indeling/keuze-opslag";
import { bouwRapportDocument, renderReportPdf } from "./pdf-renderer";
import { MAANDNAMEN, STANDAARD_OPBOUW, bouwOpbouw, kiesRapportIndeling, pdfPropsUitRapport, rapportInTaal, rapportInhoudUit, type RapportOpbouw, type ReportPdfProps } from "./rapport-opbouw";
import { leesRapportOpbouw } from "./rapport-indeling";
import { leesRapportMerk } from "./rapport-merk";
import { FIXTURES, JPEG_FOTO, elementenVan, fixture, maakPng, metOpslag, paginaVingerafdrukken, tekstPerPagina } from "./__rapport_pdf_hulp";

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

    // Het pad van de ROUTE: de opgeslagen secties (rd) door rapportInhoudUit, leesRapportOpbouw zonder
    // sessie, leesRapportMerk (white label, rapport-merk.ts) en pdfPropsUitRapport, voor een klant zonder
    // keuze onder een bureau.
    const { clientName, reportMonth, reportYear, generatedAt, ...rd } = props;
    const zaaiBureau = (whitelabel: boolean, logo: Uint8Array, gevraagd: string[]) => {
      vergeetTabelstand();
      const db = new FakeSupabase();
      db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
      db.seed("agencies", [{ id: "a1", licentie: "growth", whitelabel_actief: whitelabel }]);
      return metOpslag(db, { "agency-logos/a1/logo.png": logo }, gevraagd) as unknown as SupabaseClient;
    };
    const route = (opbouw: RapportOpbouw, logos: { brandLogoUrl?: string; clientLogoUrl?: string; bureauLogoUrl?: string }) => pdfPropsUitRapport({
      rd, rapportTitel: "titel van de rij", clientName, reportMonth: MAANDNAMEN.indexOf(reportMonth) + 1, reportYear, generatedAt,
      brandLogoUrl: logos.brandLogoUrl, clientLogoUrl: logos.clientLogoUrl, bureauLogoUrl: logos.bureauLogoUrl, opbouw,
    });

    // G2: white label met een ONGELDIG logo (alleen de 8 signatuurbytes): het merk, en precies de golden.
    {
      const gevraagd: string[] = [];
      const db = zaaiBureau(true, new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), gevraagd);
      const uitkomst = await leesRapportOpbouw(db, "k1", rapportInhoudUit(rd), "2026-12-07");
      // Eerst de indelingslezer: die vraagt geen logo (dat doet alleen leesRapportMerk).
      check(`${naam}: G2 de indelingslezer (bureau met white label) geeft de standaard en vraagt geen logo`, uitkomst.ok && gevraagd.length === 0 && JSON.stringify(uitkomst.opbouw) === JSON.stringify(STANDAARD_OPBOUW), JSON.stringify([uitkomst, gevraagd]));
      const merk = await leesRapportMerk(db, "k1");
      check(`${naam}: G2 het merk: ongeldig logo, terugval`, merk.verslag.logo === "merk" && merk.verslag.reden === "logo_kop_ongeldig" && merk.bureauLogoUrl === undefined, JSON.stringify(merk.verslag));
      if (uitkomst.ok) {
        check(`${naam}: de maand komt terug als naam`, route(uitkomst.opbouw, {}).reportMonth === reportMonth && route(uitkomst.opbouw, {}).title === props.title);
        const viaRoute = paginaVingerafdrukken(bouwRapportDocument(route(uitkomst.opbouw, { bureauLogoUrl: merk.bureauLogoUrl })));
        check(`${naam}: G2 het pad van de route, dezelfde boom`, JSON.stringify(viaRoute) === JSON.stringify(g.bomen), eersteVerschil(viaRoute, g.bomen));
        const viaRouteLogos = paginaVingerafdrukken(bouwRapportDocument(route(uitkomst.opbouw, { brandLogoUrl: "data:merk", clientLogoUrl: "data:klant", bureauLogoUrl: merk.bureauLogoUrl })));
        check(`${naam}: G2 het pad van de route met logo's, dezelfde boom (het merklogo)`, JSON.stringify(viaRouteLogos) === JSON.stringify(g.bomenMetLogos), eersteVerschil(viaRouteLogos, g.bomenMetLogos));
      }
    }

    // G3: GEEN white label, wel een geldig logo in de bucket: geen download, en precies de golden (boom en tekst).
    {
      const gevraagd: string[] = [];
      const db = zaaiBureau(false, maakPng(64, 64), gevraagd);
      const merk = await leesRapportMerk(db, "k1");
      check(`${naam}: G3 zonder white label: geen_whitelabel, geen download`, merk.verslag.reden === "geen_whitelabel" && merk.bureauLogoUrl === undefined && gevraagd.length === 0, JSON.stringify([merk.verslag, gevraagd]));
      const props3 = route(STANDAARD_OPBOUW, { brandLogoUrl: "data:merk", clientLogoUrl: "data:klant", bureauLogoUrl: merk.bureauLogoUrl });
      check(`${naam}: G3 de props hebben geen zonderStandaardOmslagfoto`, !("zonderStandaardOmslagfoto" in props3));
      const boom = paginaVingerafdrukken(bouwRapportDocument(props3));
      check(`${naam}: G3 de boom met logo's gelijk aan de golden`, JSON.stringify(boom) === JSON.stringify(g.bomenMetLogos), eersteVerschil(boom, g.bomenMetLogos));
      // Eén echte render (demo) volstaat: de props zijn die van route({}), en de boom hierboven is per fixture gelijk.
      if (naam === "demo") {
        const tekst = await tekstPerPagina(await renderReportPdf(route(STANDAARD_OPBOUW, { bureauLogoUrl: merk.bureauLogoUrl })));
        check(`${naam}: G3 de tekst per pagina (echte render) gelijk aan de golden`, JSON.stringify(tekst) === JSON.stringify(g.paginas), eersteVerschil(tekst, g.paginas));
      }
    }

    // G4: white label en een geldige PNG: het bureaulogo op elke merkplek, geen merklogo, geen standaardfoto.
    {
      const gevraagd: string[] = [];
      const db = zaaiBureau(true, maakPng(64, 64), gevraagd);
      const merk = await leesRapportMerk(db, "k1");
      check(`${naam}: G4 met white label: het bureaulogo`, merk.verslag.logo === "bureau" && !!merk.bureauLogoUrl && gevraagd.length === 1, JSON.stringify(merk.verslag));
      const bureau = merk.bureauLogoUrl ?? "ontbreekt";
      const standaard = elementenVan(bouwRapportDocument(route(STANDAARD_OPBOUW, { brandLogoUrl: "data:merk", clientLogoUrl: "data:klant" })), Image).map((e) => e.props.src);
      const metProps = route(STANDAARD_OPBOUW, { brandLogoUrl: "data:merk", clientLogoUrl: "data:klant", bureauLogoUrl: bureau });
      const srcs = elementenVan(bouwRapportDocument(metProps), Image).map((e) => e.props.src);
      const aantalMerk = standaard.filter((s) => s === "data:merk").length;
      check(`${naam}: G4 nergens het merklogo`, !srcs.includes("data:merk"));
      check(`${naam}: G4 het bureaulogo op precies de plekken van het merklogo (${aantalMerk})`, aantalMerk > 0 && srcs.filter((s) => s === bureau).length === aantalMerk, `${srcs.filter((s) => s === bureau).length}`);
      check(`${naam}: G4 precies één klantlogo`, srcs.filter((s) => s === "data:klant").length === 1);
      // De standaardfoto (public/images/cover-photo.jpg) toont het logo van een ander bureau: met white label weg.
      const foto = (l: unknown[]) => l.filter((s) => typeof s === "string" && s.startsWith("data:image/jpeg")).length;
      check(`${naam}: G4 de standaard omslagfoto staat er zonder white label wel, met niet`, foto(standaard) === 1 && foto(srcs) === 0, `${foto(standaard)} / ${foto(srcs)}`);
      const metEigenFoto = elementenVan(bouwRapportDocument({ ...metProps, coverImageUrl: "data:eigen-foto" }), Image).map((e) => e.props.src);
      check(`${naam}: G4 een eigen coverImageUrl blijft ook met white label`, metEigenFoto.includes("data:eigen-foto"));
      // De echte render alleen op de demo, zoals G3: de boom hierboven (bureaulogo op elke merkplek, geen
      // merklogo, geen standaardfoto) is per fixture getoetst; de renders van landen en combi toetsten niets
      // wat de boom niet al toetst (gemeten 7 december 2026: 15,5 naar 14,1 s CPU voor het hele bestand).
      if (naam === "demo") {
        const pdf = await renderReportPdf(route(STANDAARD_OPBOUW, { bureauLogoUrl: bureau }));
        const tekst = await tekstPerPagina(pdf);
        check(`${naam}: G4 de tekst per pagina (echte render) gelijk aan de golden`, JSON.stringify(tekst) === JSON.stringify(g.paginas), eersteVerschil(tekst, g.paginas));
        // Het logo staat echt in de PDF (react-pdf laat een beeld dat hij niet leest stil weg): precies één
        // beeld, van 64 breed (het bureaulogo; de omslagfoto is 1200 breed en hoort er niet in).
        const bytes = pdf.toString("latin1");
        check(`${naam}: G4 de PDF bevat precies één beeld, het bureaulogo van 64 breed`, (bytes.match(/\/Subtype \/Image/g) ?? []).length === 1 && /\/Width 64\b/.test(bytes) && !/\/Width 1200\b/.test(bytes));
        // G6: geen merktekst in de echte render met bureaulogo, ook niet in de PDF-metadata (de Info-dictionary
        // staat ongecomprimeerd in de bytes; Producer/Creator zijn die van react-pdf).
        check(`${naam}: G6 geen Ctrl PPC in de tekst of de metadata van de PDF met bureaulogo`, !/ctrl\s*ppc|ctrlppc/i.test(tekst.join("\n")) && !/ctrl\s*ppc|ctrlppc/i.test(bytes));
      }
      // Voor landen en combi: de tekst met bureaulogo is die van de golden (de boom verschilt alleen in
      // beelden), dus geen merktekst in de golden is geen merktekst in hun PDF.
      check(`${naam}: G6 geen Ctrl PPC in de tekst van de golden`, !/ctrl\s*ppc|ctrlppc/i.test(g.paginas.join("\n")));
    }
  }

  console.log("G5 een JPEG als bureaulogo (demo)");
  {
    const demo = fixture("demo");
    const { clientName, reportMonth, reportYear, generatedAt, ...rd } = demo;
    vergeetTabelstand();
    const db = new FakeSupabase();
    db.seed("accounts", [{ client_id: "k1", agency_id: "a1" }]);
    db.seed("agencies", [{ id: "a1", whitelabel_actief: true }]);
    // JPEG_FOTO: alleen om de bytes van een echte JPEG (zie __rapport_pdf_hulp.ts).
    const merk = await leesRapportMerk(metOpslag(db, { "agency-logos/a1/logo.png": JPEG_FOTO }) as unknown as SupabaseClient, "k1");
    check("G5 de JPEG is het bureaulogo", merk.verslag.logo === "bureau" && merk.verslag.soort === "jpeg" && !!merk.bureauLogoUrl?.startsWith("data:image/jpeg;base64,"), JSON.stringify(merk.verslag));
    const props = pdfPropsUitRapport({
      rd, rapportTitel: "titel", clientName, reportMonth: MAANDNAMEN.indexOf(reportMonth) + 1, reportYear, generatedAt,
      brandLogoUrl: undefined, clientLogoUrl: undefined, bureauLogoUrl: merk.bureauLogoUrl, opbouw: STANDAARD_OPBOUW,
    });
    const tekst = await tekstPerPagina(await renderReportPdf(props));
    check("G5 rendert, tekst gelijk aan de golden", JSON.stringify(tekst) === JSON.stringify(gold("demo").paginas), eersteVerschil(tekst, gold("demo").paginas));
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
