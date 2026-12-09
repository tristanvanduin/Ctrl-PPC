// Test: wanneer het accounttype, de conversieacties en de sector als INGESTELD tellen (GO7, review B2).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__accounttype_instellingen_test.ts
//
// Eerst telde elke rij in client_settings als "accounttype ingesteld": een klant met kpi_targets zonder
// CPA- of ROAS-doel en zonder primaire actie kreeg via determineAccountType stil "E-commerce (ROAS)",
// zonder aanname en zonder vraag. En "conversieacties bekend" was waar voor elke rij, ook met een lege
// conversion_actions. De sector werd bij een rode meting afgeleid uit dat aangenomen type.

import { accounttypeUitInstellingen } from "./helpers";
import { doelenMetAanname, onbekendDoelenBlok } from "@/lib/prompts/monthly-v2";
import { buildGoalsSection, determineAccountType } from "@/lib/prompts/sop-prompts";
import { sectorbenchmarkToegestaan, stelDiagnoses } from "./maand-v3/diagnose";
import { bouwFeitenblad } from "./maand-v3/feitenblad";
import { diagnoseContext, lfDiagnoseInvoer } from "./maand-v3/__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

// kpi_targets zonder doelen (zo staat een nieuwe klant vaak in client_settings).
const leeg = { cpaTarget: 0, roasTarget: 0, revenueMode: "growth" as const, conversionsMode: "growth" as const, revenueAbsolute: 0, revenueGrowthPct: 0, conversionsAbsolute: 0, conversionsGrowthPct: 0 };
check("kpi_targets zonder doelen: determineAccountType valt terug op ecommerce_roas", determineAccountType(leeg) === "ecommerce_roas");
check("kpi_targets zonder doelen en zonder primaire actie: NIET ingesteld", accounttypeUitInstellingen(leeg) === false);
check("een ROAS-doel: ingesteld", accounttypeUitInstellingen({ ...leeg, roasTarget: 4 }) === true);
check("een CPA-doel: ingesteld", accounttypeUitInstellingen({ ...leeg, cpaTarget: 25 }) === true);
check("een primaire actie: ingesteld", accounttypeUitInstellingen({ ...leeg, primaryConversionAction: "Lead formulier" }) === true);
check("een lege primaire actie telt niet", accounttypeUitInstellingen({ ...leeg, primaryConversionAction: "  " }) === false);

// Het doelenblok: wel een rij in client_settings (met een omzetdoel), maar geen accounttype. Alleen de
// regel Accounttype wordt een aanname; het omzetdoel blijft staan.
const metOmzet = buildGoalsSection({ ...leeg, revenueMode: "absolute", revenueAbsolute: 120000, accountType: "ecommerce_roas" });
const blok = onbekendDoelenBlok({ accounttypeLabel: "leads (L)", accounttypeId: "D1", metingId: "D2" });
const uit = doelenMetAanname(metOmzet, blok, { heleBlok: false, meetprofielOnbekend: true });
check("de stille 'E-commerce (ROAS-gestuurd)' is weg", !/E-commerce \(ROAS-gestuurd\)/.test(uit), uit);
check("het accounttype is een aanname met de vraag om bevestiging", /Accounttype: NIET INGESTELD\. Aanname uit de data: leads \(L\) \(\{D1\}\)/.test(uit));
check("het ingestelde omzetdoel blijft staan", /Omzet jaardoel/.test(uit));
check("conversieacties onbekend: de regel Meetprofiel erbij", /^Meetprofiel:/m.test(uit));
check("conversieacties bekend: geen regel Meetprofiel", !/^Meetprofiel:/m.test(doelenMetAanname(metOmzet, blok, { heleBlok: false, meetprofielOnbekend: false })));
check("niets ingesteld en geen doel: het hele blok", doelenMetAanname(metOmzet, blok, { heleBlok: true, meetprofielOnbekend: true }) === blok);

// De sectorbenchmark (ontwerp 3.2): niet bij een rode meting zonder ingestelde sector.
const diagnoses = stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), diagnoseContext()).diagnoses;
check("LF-vorm: de meting is rood", diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood"));
check("rode meting, sector niet ingesteld: geen sectorbenchmark", sectorbenchmarkToegestaan({ sectorIngesteld: false, diagnoses }) === false);
check("rode meting, sector wel ingesteld: wel", sectorbenchmarkToegestaan({ sectorIngesteld: true, diagnoses }) === true);
const groen = diagnoses.map((d) => (d.detector === "meting" ? { ...d, uitkomst: "groen" as const } : d));
check("groene meting, sector niet ingesteld: wel (afgeleid uit het type)", sectorbenchmarkToegestaan({ sectorIngesteld: false, diagnoses: groen }) === true);

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
