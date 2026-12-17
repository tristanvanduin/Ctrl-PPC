// Test: de meetdiagnose "waarde bruikbaar, telling gemengd", de doelen per campagne en de verkoopimport in batches (jury
// maandrun 17 december 2026, verbeterpunten 4 en 7, fouten e en f).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__meting_gemengd_test.ts
//
// De analyse noemde de waardemeting "onbruikbaar", terwijl de waarde sinds de start van een verkoopimport vrijwel helemaal
// uit verkopen kwam: kapot was de TELLING (leads van een paar tientjes naast orders van duizenden in één kolom). De meetactie
// was "controleer welke conversieacties primair tellen", wat de diagnose al opsomde. D25 zei "geen doel ingesteld" terwijl een
// campagne op een Doel-CPA bood. En de verkoopimport kwam in batches: de laatste weken van de focusmaand stonden nog op een
// fractie van de gewone waarde, en niets zei dat ze voorlopig waren. Op de oude code faalt elk blok (geen waardeUitVerkopen,
// geen doelenInAccount, geen batchImport, de vaste meetcontrole). Verzonnen namen en bedragen.

import { bouwFeitenblad } from "./feitenblad";
import { doelenInAccount, koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { readFileSync } from "node:fs";
import { batchImport, batchWekenVan, BATCH_MIN_BASIS_WEKEN, BATCH_RECENTE_WEKEN, type Conversieactie } from "./detectoren-blok-c-data";
import { WAARDE_UIT_VERKOPEN_MIN, waardeUitVerkopen } from "./kansen";
import { kiesActies, renderKlantFormat } from "./format";
import { vulVerwijzingenIn } from "./feit-render";
import { aanbevelingenMetLot } from "@/lib/analysis/maand-aanbevelingen";
import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import { ALFA, BETA, diagnoseContext as ctx, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const maanden = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
// Leads (chat 20 per stuk, bellen zonder waarde) het hele jaar; vanaf juli een verkoopimport met orders van duizenden.
const rijen = (verkoopWaarde: number) => maanden.flatMap((m) => [
  { month: `${m}-01`, campaign_name: ALFA, conversion_action_name: "Chataanvraag", conversions: 40, conversions_value: 800 },
  { month: `${m}-01`, campaign_name: ALFA, conversion_action_name: "Belverzoek", conversions: 30, conversions_value: 0 },
  ...(m >= "2026-07" ? [{ month: `${m}-01`, campaign_name: ALFA, conversion_action_name: "Verkoop import", conversions: 5, conversions_value: verkoopWaarde }] : []),
]);

// ── 4: waarde bruikbaar, telling gemengd ──────────────────────────────────────
{
  const v = waardeUitVerkopen({ focusMaand: "2026-11", actieMaanden: rijen(30000) });
  check("4: de waarde komt sinds juli vrijwel helemaal uit verkopen", !!v && v.sinds === "2026-07" && v.aandeelVerkoop >= WAARDE_UIT_VERKOPEN_MIN && v.leadActies.join(",") === "Chataanvraag,Belverzoek", JSON.stringify(v));
  const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: rijen(30000) });
  const u = stelDiagnoses(blad, ctx({ conversieactieMaanden: rijen(30000) }));
  koppelDiagnoses(blad, u);
  const m = u.diagnoses.find((d) => d.detector === "meting")!;
  check("4: het label zegt 'telling gemengd' en 'waarde bruikbaar als ROAS op verkopen', niet 'onbruikbaar'", /^telling gemengd/.test(m.label) && /bruikbaar als ROAS op verkopen/.test(m.label) && !/onbruikbaar/.test(m.label) && m.waardeUitVerkopenSinds === "2026-07", m.label);
  const actie = m.gevolgen.kandidaatActies.find((k) => k.laag === "meting");
  check("4: een concrete meetactie: leads bij naam secundair, met een klaar-criterium", !!actie && /De leads \("Chataanvraag" en "Belverzoek"\) secundair zetten/.test(actie.ingreep) && /Klaar als de kolom Conversies alleen verkopen telt/.test(actie.ingreep), actie?.ingreep);
  check("4: geen nieuwe leidende aankoopactie naast een verkoopactie die al bestaat", !m.gevolgen.kandidaatActies.some((k) => /nieuwe leidende aankoopactie/.test(k.ingreep)));
  const md = renderKlantFormat({ cijferregels: ["- 2026-11: kosten 28.000, 75 conversies.", "- Tegen 2025-11: conversies -10,0%, kosten +2,0%, impressies +1,0%."], diagnoses: u.diagnoses, acties: kiesActies({ aanbevelingen: [], diagnoses: u.diagnoses }), onbesprokenVerliesposten: [], blad });
  check("4: de samenvatting zegt dat de waarde zelf uit verkopen komt, niet 'niet te vertrouwen'", /De waarde zelf komt sinds juli 2026 vrijwel helemaal uit verkopen/.test(md) && !/ze zijn nu niet te vertrouwen/.test(md), md.split("\n").filter((r) => /Conversiewaarde/.test(r)).join(" | "));

  // Tegenvoorbeeld: de waarde komt grotendeels uit leads (verkopen 2.000 per maand naast 800 leadwaarde: 71%).
  const weinig = rijen(2000);
  const m2 = stelDiagnoses(bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: weinig }), ctx({ conversieactieMaanden: weinig })).diagnoses.find((d) => d.detector === "meting")!;
  check("4 tegenvoorbeeld: onder de grens geen 'waarde bruikbaar'", !/telling gemengd/.test(m2.label) && !m2.waardeUitVerkopenSinds, m2.label);

  // De meetcontrole bovenaan de eindaanbevelingen is die concrete actie, niet de vaste controlevraag.
  const stappen = [{ stepNumber: 1, findings: [{ issue_cluster: "tracking_cvr_drop" }], actions: [], narrative: "", step_conclusion: "" }] as unknown as ParsedStepOutput[];
  const met = aanbevelingenMetLot(stappen, { stappenZonderData: [], meetcontrole: { handeling: actie!.ingreep } }).aanbevelingen[0];
  const zonder = aanbevelingenMetLot(stappen, { stappenZonderData: [] }).aanbevelingen[0];
  check("4: de meetcontrole neemt de concrete meetactie over", met?.handeling === actie!.ingreep && /Controleer welke conversieacties primair tellen/.test(zonder?.handeling ?? ""), met?.handeling);
}

// ── 4: doelen per campagne in het account (D25) ──────────────────────────────
{
  const strategie = (naam: string, over: Partial<CampagneStrategie>): CampagneStrategie => ({ naam, type: "SEARCH", strategie: "max_conversies", strategieRuw: "MAXIMIZE_CONVERSIONS", doel: null, dagbudget: 100, status: "ENABLED", actief: true, budgetverlies: null, ...over });
  const biedstrategieen = [strategie(ALFA, { strategie: "doel_cpa", strategieRuw: "TARGET_CPA", doel: 120, doelBron: "campagne" }), strategie(BETA, {})];
  const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), biedstrategieen });
  const d = doelenInAccount(blad, true);
  const tekst = d ? vulVerwijzingenIn(d.toelichting, blad).tekst : "";
  check("4: een Doel-CPA op een campagne is een doel in het account, met het werkelijke cijfer ernaast", !!d && /geen doel van de klant, wel een doel in het account/.test(d.label) && /"Campagne Alfa \[TOF\]": Doel-CPA \{[A-Z]+\d+\}, werkelijk \{[A-Z]+\d+\}/.test(d.toelichting) && /120/.test(tekst), `${d?.label} | ${tekst}`);
  check("4: bij een gemengde kolom staat erbij waarop de Doel-CPA stuurt", !!d && /leads en verkopen samen/.test(d.toelichting));
  const u = stelDiagnoses(blad, ctx({ strategieen: biedstrategieen }));
  check("4: D25 zegt dan niet 'geen doel ingesteld'", !u.diagnoses.some((x) => /geen doel ingesteld/.test(x.label)) && u.diagnoses.some((x) => /wel een doel in het account/.test(x.label)));
  check("4 tegenvoorbeeld: zonder doel in het account blijft 'geen doel ingesteld'", doelenInAccount(bouwFeitenblad(lfDiagnoseInvoer()), true) === null && stelDiagnoses(bouwFeitenblad(lfDiagnoseInvoer()), ctx()).diagnoses.some((x) => /geen doel ingesteld/.test(x.label)));
}

// ── 7: de verkoopimport in batches ───────────────────────────────────────────
{
  const actie = (naam: string, soort: string): Conversieactie => ({ naam, soort, primair: true, inConversies: true, actief: true, waarde: "dynamisch", telling: "elke conversie", nieuw: false, nieuwVanaf: null });
  const acties = [actie("Verkoop import", "import (offline of extern)"), actie("Chataanvraag", "Google-tag op de website"), actie("Belverzoek", "telefoon")];
  const actieRijen = [{ name: "Verkoop import", click_through_lookback_window_days: 60 }];
  // Weken van september t/m november: gewoon rond 7.000 per week, de laatste twee weken van november nog maar een fractie.
  const weekStarts = ["2026-08-31", "2026-09-07", "2026-09-14", "2026-09-21", "2026-09-28", "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"];
  const weken = weekStarts.map((w, i) => ({ week_start: w, conversions_value: i >= weekStarts.length - 2 ? 500 : 7000 }));
  const b = batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken });
  check("7: de laatste weken van een importactie met veel minder waarde zijn voorlopig, met het terugkijkvenster", !!b && b.acties[0] === "Verkoop import" && b.wekenLaag.join(",") === "2026-11-16,2026-11-23" && b.voorlopigVanaf === "2026-11-16" && b.terugkijkDagen === 60 && b.uiterlijk === "2027-01-29", JSON.stringify(b));
  check("7 tegenvoorbeeld: gewone weken geven geen signaal", batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken: weekStarts.map((w) => ({ week_start: w, conversions_value: 7000 })) }) === null);
  check("7 tegenvoorbeeld: zonder importactie (een tag) geen signaal", batchImport({ focusMaand: "2026-11", acties: [actie("Verkoop import", "Google-tag op de website")], actieMaanden: rijen(30000), weken }) === null);
  // Zonder weken de maandtoets: de import bracht in november een fractie van haar mediaan.
  const maandLaag = rijen(30000).map((r) => (r.conversion_action_name === "Verkoop import" && r.month.startsWith("2026-11") ? { ...r, conversions_value: 4000 } : r));
  const bm = batchImport({ focusMaand: "2026-11", acties, actieMaanden: maandLaag });
  check("7: zonder weken de maandtoets, met het standaardvenster van 90 dagen", !!bm && bm.voorlopigVanaf === "2026-11-01" && bm.terugkijkDagen === 90 && bm.uiterlijk === "2027-02-28", JSON.stringify(bm));

  // Review 17 december 2026: een losse lage week tussen gewone weken is ruis, geen batch die nog niet kwam (de oude regel
  // "een lage week midden in de recente weken telt ook" markeerde hem). Ook één lage week aan het eind is te weinig.
  const ruis = weekStarts.map((w, i) => ({ week_start: w, conversions_value: i === weekStarts.length - 4 ? 200 : 7000 }));
  check("7 tegenvoorbeeld: een losse lage week gevolgd door gewone weken geeft geen signaal", batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken: ruis }) === null, JSON.stringify(batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken: ruis })));
  const eenLaag = weekStarts.map((w, i) => ({ week_start: w, conversions_value: i === weekStarts.length - 1 ? 200 : 7000 }));
  check("7 tegenvoorbeeld: één lage week aan het eind geeft geen signaal", batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken: eenLaag }) === null);

  // Review 17 december 2026: de route laadde de weken van twee maanden tot het eind van de focusmaand (8 of 9 weken), dus
  // hoogstens 3 basisweken: de weektoets kwam nooit verder dan "geen niveau". Nu vanaf drie maanden ervoor tot vandaag.
  check("7: het weekvenster van de route begint drie maanden voor de focusmaand", batchWekenVan("2026-11") === "2026-08-01", batchWekenVan("2026-11"));
  // Alle hele weken vanaf 1 augustus tot een run op 17 december (week_start + 6 <= vandaag: t/m 7 december).
  const routeWeken: string[] = [];
  for (let d = new Date(Date.UTC(2026, 7, 3)); d.toISOString().slice(0, 10) <= "2026-12-11"; d.setUTCDate(d.getUTCDate() + 7)) routeWeken.push(d.toISOString().slice(0, 10));
  check("7: dat zijn genoeg weken voor een gewoon niveau", routeWeken.length >= BATCH_RECENTE_WEKEN + BATCH_MIN_BASIS_WEKEN, String(routeWeken.length));
  // Basisweken die zelf schommelen (ook twee lage na elkaar in september), november gewoon, de twee weken erna nog niet binnen.
  const schommel = [9000, 4000, 15000, 6000, 11000, 300, 150, 2500, 20000, 40000, 18000, 3500, 9000, 12000, 16000, 14000];
  const metNa = routeWeken.map((w, i) => ({ week_start: w, conversions_value: w >= "2026-11-30" ? 150 : schommel[i % schommel.length] }));
  const bn = batchImport({ focusMaand: "2026-11", acties, actieRijen, actieMaanden: rijen(30000), weken: metNa });
  check("7: met de weken na de focusmaand: voorlopig vanaf de eerste week die nog niet binnen is", !!bn && bn.wekenLaag.join(",") === "2026-11-30,2026-12-07" && bn.voorlopigVanaf === "2026-11-30", JSON.stringify(bn));
  const bron = readFileSync(new URL("../../../app/api/analysis/monthly/route.ts", import.meta.url), "utf8");
  check("7: de route laadt de batchweken vanaf batchWekenVan tot vandaag en geeft die door", /laadAccountWeken\(supabase, clientId, batchWekenVan\(analysisMonth\), analyseNu\(\)\.toISOString\(\)\.slice\(0, 10\)\)/.test(bron) && /accountWeken: batchWeken\.data/.test(bron));

  // In de meetdiagnose: de voorlopige weken, het venster, een vraag naar de upload, en de kanttekening in de samenvatting.
  const blad = bouwFeitenblad({ ...lfDiagnoseInvoer(), conversieactieMaanden: rijen(30000) });
  const u = stelDiagnoses(blad, ctx({ conversieactieMaanden: rijen(30000), conversieacties: acties, conversieactieCategorieen: actieRijen, accountWeken: weken, conversieactiesBekend: true }));
  const m = u.diagnoses.find((d) => d.detector === "meting")!;
  check("7: de meetdiagnose noemt de voorlopige weken en tot wanneer de import nog kan", /Voorlopig: "Verkoop import" komt binnen via een import/.test(m.toelichting) && /lees de cijfers vanaf 16 november 2026 als voorlopig/.test(m.toelichting) && /tot uiterlijk 29 januari 2027/.test(m.toelichting), m.toelichting);
  check("7: een vraag naar de upload", m.gevolgen.vragen.some((q) => /Hoe vaak worden de verkopen van "Verkoop import" geüpload/.test(q)));
  check("7: de kanttekening bij de telling (voor de samenvatting)", /komen via een import in batches: vanaf 16 november 2026 zijn de cijfers voorlopig/.test(m.kanttekeningTelling ?? ""), m.kanttekeningTelling);
}

console.log(`\nmeting gemengd: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
