// Is de conversiewaarde betekenisvol? De regel van het besluit van 12 december 2026, met de tegenvoorbeelden.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__waarde_betekenisvol_test.ts
// Alle data is verzonnen.

import { waardeBetekenisvol, type WaardeInvoer } from "./waarde-betekenisvol";
import { waardeInvoerUitRijen } from "../google-db/waarde-signaal";
import { kiesKanaaltaal, tegelsInTaal } from "./kanaaltaal";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const MAANDEN = ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"];
/** Een actie met per maand `conv` conversies en per conversie de waarde uit `perConv(i)`. */
const reeks = (actieId: string, conv: number, perConv: (i: number) => number) =>
  MAANDEN.map((maand, i) => ({ actieId, maand, conversies: conv, waarde: conv * perConv(i) }));
const invoer = (p: Partial<WaardeInvoer>): WaardeInvoer => ({ campagnes: [], acties: [], actieMaanden: [], ...p });
const oordeel = (p: Partial<WaardeInvoer>) => waardeBetekenisvol(invoer(p));

console.log("de tegenvoorbeelden van het besluit");
check("T1 een vaste telwaarde van 1 per lead is geen omzet",
  oordeel({ acties: [{ id: "lead", type: "WEBPAGE" }], actieMaanden: reeks("lead", 40, () => 1) })?.betekenisvol === false);
check("T1b ook niet als het aantal leads per maand verschilt",
  oordeel({ actieMaanden: MAANDEN.map((maand, i) => ({ actieId: "lead", maand, conversies: 10 + i * 7, waarde: 10 + i * 7 })) })?.betekenisvol === false);
check("T2 waarde 0: geen waarde", oordeel({ actieMaanden: reeks("lead", 40, () => 0) })?.reden === "geen_waarde"
  && oordeel({ actieMaanden: reeks("lead", 40, () => 0) })?.betekenisvol === false);
// Een actie die soms de vaste waarde meestuurt en soms niets: het gemiddelde per maand wisselt (0,4 .. 0,9 x 25),
// maar er komt nooit meer dan de standaardwaarde binnen.
const mix = MAANDEN.map((maand, i) => ({ actieId: "form", maand, conversies: 20, waarde: 25 * 20 * (0.4 + i * 0.1) }));
check("T3 mix van waarde en geen waarde (vaste 25 of niets): geen omzet",
  oordeel({ acties: [{ id: "form", type: "WEBPAGE", standaardwaarde: 25 }], actieMaanden: mix })?.betekenisvol === false, JSON.stringify(oordeel({ acties: [{ id: "form", type: "WEBPAGE", standaardwaarde: 25 }], actieMaanden: mix })));
check("T3b mix van 1 of niets (zonder bekende standaardwaarde): een telling",
  oordeel({ actieMaanden: MAANDEN.map((maand, i) => ({ actieId: "x", maand, conversies: 10, waarde: 3 + i })) })?.betekenisvol === false);
// Op accountniveau: een kleine actie met echte bedragen naast een grote telwaarde.
const kleinEcht = [...reeks("lead", 400, () => 1), ...MAANDEN.map((maand, i) => ({ actieId: "koop", maand, conversies: 1, waarde: 40 + i * 13 }))];
check("T3c een kleine actie met echte bedragen naast een grote telwaarde: de ROAS blijft een telling",
  oordeel({ actieMaanden: kleinEcht })?.betekenisvol === false);
check("T4 tROAS op 5% van de kosten is geen sturing op waarde",
  oordeel({ campagnes: [{ kosten: 950, biedstrategie: "MAXIMIZE_CONVERSIONS" }, { kosten: 50, biedstrategie: "TARGET_ROAS" }], actieMaanden: reeks("lead", 40, () => 1) })?.betekenisvol === false);

console.log("wat wel betekenisvol is");
check("B1 sturen op waarde met een wezenlijk deel van de kosten (max. conversiewaarde op 60%)",
  oordeel({ campagnes: [{ kosten: 600, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }, { kosten: 400, biedstrategie: "TARGET_CPA" }], actieMaanden: reeks("lead", 40, () => 1) })?.reden === "waardesturing");
check("B1b tROAS op precies een kwart van de kosten telt", oordeel({ campagnes: [{ kosten: 25, biedstrategie: "TARGET_ROAS" }, { kosten: 75, biedstrategie: "MANUAL_CPC" }] })?.betekenisvol === true);
check("B2 offline geïmporteerde waarde (upload van klikken) met bedragen", (() => {
  const o = oordeel({ acties: [{ id: "lead", type: "WEBPAGE" }, { id: "deal", type: "UPLOAD_CLICKS" }],
    actieMaanden: [...reeks("lead", 40, () => 1), ...reeks("deal", 3, (i) => 900 + i * 50)] });
  return o?.betekenisvol === true && o.reden === "offline_waarde";
})());
check("B2b offline met een vaste waarde uit het CRM (250 per gekwalificeerde lead) telt ook",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CALLS" }], actieMaanden: reeks("q", 5, () => 250) })?.betekenisvol === true);
check("B2c offline met alleen de standaardwaarde van de actie is een telwaarde",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CLICKS", standaardwaarde: 250 }], actieMaanden: reeks("q", 5, () => 250) })?.betekenisvol === false);
check("B2d offline met waarde 1 per conversie is een telling",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CLICKS" }], actieMaanden: reeks("q", 5, () => 1) })?.betekenisvol === false);
check("B3 een waarde per conversie die echt varieert (orderwaarden)", (() => {
  const o = oordeel({ actieMaanden: reeks("koop", 30, (i) => [62, 88, 71, 104, 59, 93][i]) });
  return o?.betekenisvol === true && o.reden === "waarde_varieert";
})());
check("B3b 'altijd de standaardwaarde' aan: nooit variatie, ook niet als de maanden schuiven",
  oordeel({ acties: [{ id: "koop", type: "WEBPAGE", altijdStandaard: true }], actieMaanden: reeks("koop", 30, (i) => 50 + i) })?.betekenisvol === false);
check("B4 niets te lezen: onbekend (null)", waardeBetekenisvol({ campagnes: null, acties: null, actieMaanden: null }) === null);

console.log("de lezer: ruwe rijen in de vorm van de regel");
const uitRijen = waardeInvoerUitRijen({
  campagneMaanden: [{ campaign_id: "1", cost: "300" }, { campaign_id: "1", cost: 300 }, { campaign_id: "2", cost: 400 }],
  campagneMeta: [{ campaign_id: "1", bidding_strategy: "MAXIMIZE_CONVERSION_VALUE" }, { campaign_id: "2", bidding_strategy: "TARGET_CPA" }],
  acties: [{ conversion_action_id: "9", type: "UPLOAD_CLICKS", default_value: "1", always_use_default_value: false }],
  actieMaanden: [{ conversion_action_id: "9", month: "2026-03-01", conversions: "2", conversions_value: "20" }],
});
check("R1 kosten per campagne opgeteld, met de biedstrategie erbij", JSON.stringify(uitRijen.campagnes) === JSON.stringify([{ kosten: 600, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }, { kosten: 400, biedstrategie: "TARGET_CPA" }]));
check("R2 acties en maanden als getallen", uitRijen.acties?.[0].standaardwaarde === 1 && uitRijen.actieMaanden?.[0].maand === "2026-03" && uitRijen.actieMaanden?.[0].waarde === 20);
check("R3 een onleesbare bron blijft null", waardeInvoerUitRijen({ campagneMaanden: null, campagneMeta: null, acties: null, actieMaanden: null }).campagnes === null);
check("R4 en dat geeft samen het oordeel: 60% op max. conversiewaarde", waardeBetekenisvol(uitRijen)?.reden === "waardesturing");

console.log("de taal die eruit volgt");
const lead = (waarde: boolean | null) => kiesKanaaltaal({ heeftOmzet: true, sjabloon: "leadgen_b2b", leadSignaal: false, bewust: true, waardeBetekenisvol: waarde });
check("K1 Leadgen B2B met een telwaarde: leads, geen ROAS (de oude regel gaf de omzettaal)", lead(false) === "leads");
check("K2 Leadgen B2B met betekenisvolle waarde: leads met waarde ernaast", lead(true) === "leads_waarde");
check("K3 niet bewezen (null): leads", lead(null) === "leads");
check("K4 elke leadtaal: Beurs en Management met leadsignaal ook", kiesKanaaltaal({ heeftOmzet: true, sjabloon: "beurs", leadSignaal: true, bewust: false, waardeBetekenisvol: true }) === "leads_waarde"
  && kiesKanaaltaal({ heeftOmzet: true, sjabloon: "management", leadSignaal: true, bewust: false, waardeBetekenisvol: false }) === "leads");
check("K5 zonder leadtaal verandert niets: met omzet de omzettaal", (["standaard", "ecommerce", "lokaal"] as const).every((s) =>
  kiesKanaaltaal({ heeftOmzet: true, sjabloon: s, leadSignaal: true, bewust: true, waardeBetekenisvol: false }) === "omzet")
  && kiesKanaaltaal({ heeftOmzet: true, sjabloon: "beurs", leadSignaal: false, bewust: true, waardeBetekenisvol: false }) === "omzet");
const vijf = ["Conversies", "Omzet", "Advertentiekosten", "ROAS", "CPA"].map((label) => ({ label }));
check("K6 de tegels: leads, kosten en CPL voorop, dan conversiewaarde en ROAS",
  tegelsInTaal(vijf, "leads_waarde").map((t) => t.label).join(",") === "Leads,Advertentiekosten,CPL,Conversiewaarde,ROAS");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
