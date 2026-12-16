// Test: de samenvatting bovenaan de maandanalyse na de jury van 11 december 2026 (verbeterpunt 6).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__samenvatting_test.ts
//
// De samenvatting noemde geen enkel resultaat, zette "Schommeling binnen de spreiding van twaalf maanden, geen breuk"
// (groen) naast een rode meting en een ingestort Shopping-aanbod, noemde de verliesposten als feit terwijl de eigen
// diagnoses "nog geen bewijs" zeiden, en droeg regelcodes (A-01, B-06, R2) in de klanttekst. Op de oude code faalt elk
// blok hieronder. Nep-data in de vorm van de run (__lf_vorm.ts).

import { bouwFeitenblad } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { kiesActies, metTelKanttekening, waardeRegelNietTeLezen, renderKlantFormat, speeltRegels, zonderRegelcodes, NIET_DOEN_KOP } from "./format";
import { diagnoseContext, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const blad = bouwFeitenblad(lfDiagnoseInvoer());
const uitslag = stelDiagnoses(blad, diagnoseContext());
koppelDiagnoses(blad, uitslag);
const D = uitslag.diagnoses;
check("vooraf: de meting is rood en het aanbod kromp", D.some((d) => d.detector === "meting" && d.uitkomst === "rood") && D.some((d) => d.detector === "aanbod" && d.uitkomst === "rood"));
check("vooraf: de breukdiagnose is groen (schommeling)", D.some((d) => d.detector === "breuk" && d.uitkomst === "groen"));

const speelt = speeltRegels(D, [], 10);
check("geen groene 'schommeling, geen breuk' naast een rode meting", !speelt.some((r) => /schommeling binnen de spreiding/i.test(r)), speelt.join(" | "));
check("verliesposten bij een rode meting: kandidaten, nog geen bewijs", speelt.some((r) => /^- Verliesposten \(kandidaten, nog geen bewijs zolang de meting rood is/.test(r)), speelt.join(" | "));

const regels = ["- november 2026: kosten US$ 28.758,10, 80,6 conversies, conversiewaarde US$ 3.860,86, ROAS 0,13.", "- ROAS valt BUITEN de spreiding van de 12 maanden ervoor."];
// Besluit eigenaar (13 december 2026): het aantal conversies blijft zichtbaar; alleen conversiewaarde en ROAS gaan weg,
// met de reden. Op de oude code stond er "Conversies, conversiewaarde en ROAS staan hier bewust niet".
check("de waarderegel bij een rode meting, met de reden", waardeRegelNietTeLezen(regels, "telling onbruikbaar") === "- Conversiewaarde en ROAS staan hier bewust niet: ze zijn nu niet te vertrouwen (telling onbruikbaar).");
const tekst = renderKlantFormat({ cijferregels: regels, diagnoses: D, acties: kiesActies({ aanbevelingen: [], diagnoses: D }), onbesprokenVerliesposten: [], blad });
const samenvatting = tekst.split("## Acties")[0];
check("de samenvatting noemt kosten EN conversies van de maand (eigenaar 13 dec)", /kosten US\$ 28\.758,10, 80,6 conversies/.test(samenvatting), samenvatting.slice(0, 400));
check("geen conversiewaarde of ROAS in de samenvatting bij een rode meting", !/conversiewaarde US|ROAS 0,13/.test(samenvatting), samenvatting.slice(0, 400));
check("nooit meer 'Conversies, conversiewaarde en ROAS staan hier bewust niet'", !/Conversies, conversiewaarde en ROAS staan hier bewust niet/.test(tekst));
check("de kanttekening komt achter de eerste regel met conversies", metTelKanttekening(regels, "het aantal mist mogelijk \"X\" (normaal 9 per maand, nu 0)")[0]
  === "- november 2026: kosten US$ 28.758,10, 80,6 conversies, conversiewaarde US$ 3.860,86, ROAS 0,13 (kanttekening: het aantal mist mogelijk \"X\" (normaal 9 per maand, nu 0)).");

// Regelcodes alleen in de bijlage.
const nietDoen = tekst.split(NIET_DOEN_KOP)[1]?.split("## ")[0] ?? "";
check("'Wat we nu bewust niet doen' zonder regelcodes", nietDoen.length > 0 && !/\((?:[A-Z]-\d{2}|R\d)/.test(nietDoen), nietDoen.slice(0, 300));
// Ronde 3: ook de bijlage van het klantdocument zonder regelcodes (de diagnoses staan met nummer; de codes in de
// kwaliteitspoort van de run, quality_gate_monthly_v2).
check("ook de bijlage van het klantdocument zonder regelcodes, wel met het diagnosenummer", !/\| A-01 \|/.test(tekst) && /\| D\d+ \| /.test(tekst));
check("zonderRegelcodes: losse en samengestelde groepen", zonderRegelcodes("Niet doen (A-01, A-06). En dit (R2, B-06). En (vraag 12). Weg (A-06: geen_slim_bieden_zonder_volume). Blijft (twee weken).")
  === "Niet doen. En dit. En. Weg. Blijft (twee weken).", zonderRegelcodes("Niet doen (A-01, A-06). En dit (R2, B-06). En (vraag 12). Weg (A-06: geen_slim_bieden_zonder_volume). Blijft (twee weken)."));
check("zonderRegelcodes: een aantal of eenheid tussen haakjes blijft (3x, 4k), een beslisboomcode (8c) niet", zonderRegelcodes("Twee keer (3x) en (4k) bereik; fragmentatie (8c).") === "Twee keer (3x) en (4k) bereik; fragmentatie.", zonderRegelcodes("Twee keer (3x) en (4k) bereik; fragmentatie (8c)."));
check("de waarderegel: geen haakjes in haakjes als de reden zelf haakjes heeft", waardeRegelNietTeLezen(regels, "november 2026 is niet te lezen: \"Telefoonverkoop\" leverde niets (een import die nog niet binnen is?)") === "- Conversiewaarde en ROAS staan hier bewust niet: ze zijn nu niet te vertrouwen (november 2026 is niet te lezen: \"Telefoonverkoop\" leverde niets, een import die nog niet binnen is?).");
check("zonderRegelcodes: een code vóór een uitleg laat de uitleg staan", zonderRegelcodes("overstap weg (A-06: te weinig conversies)") === "overstap weg (te weinig conversies)");

console.log(`\nsamenvatting: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
