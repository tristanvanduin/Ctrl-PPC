// Is de conversiewaarde betekenisvol? De regel van het besluit van 12 december 2026, met de tegenvoorbeelden.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__waarde_betekenisvol_test.ts
// Alle data is verzonnen.

import { isTrap, waardeBetekenisvol, type WaardeInvoer } from "./waarde-betekenisvol";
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
  oordeel({ campagnes: [{ kosten: 600, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }, { kosten: 400, biedstrategie: "TARGET_CPA" }],
    actieMaanden: [...reeks("lead", 40, () => 1), ...reeks("koop", 2, (i) => [62, 88, 71, 104, 59, 93][i])] })?.reden === "waardesturing");
check("B1b tROAS op precies een kwart van de kosten telt", oordeel({ campagnes: [{ kosten: 25, biedstrategie: "TARGET_ROAS" }, { kosten: 75, biedstrategie: "MANUAL_CPC" }] })?.betekenisvol === true);
check("B2 offline geïmporteerde waarde (upload van klikken) met bedragen", (() => {
  const o = oordeel({ acties: [{ id: "lead", type: "WEBPAGE" }, { id: "deal", type: "UPLOAD_CLICKS" }],
    actieMaanden: [...reeks("lead", 40, () => 1), ...reeks("deal", 3, (i) => 900 + i * 50)] });
  return o?.betekenisvol === true && o.reden === "offline_waarde";
})());
check("B2b offline met een vaste waarde uit het CRM (250 per gekwalificeerde lead) telt ook",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CALLS" }], actieMaanden: reeks("q", 5, () => 250) })?.betekenisvol === true);
check("B2c offline met 'altijd de standaardwaarde' is een telwaarde",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CLICKS", standaardwaarde: 250, altijdStandaard: true }], actieMaanden: reeks("q", 5, () => 250) })?.betekenisvol === false);
// Review 12 december 2026: bij offline acties zegt de standaardwaarde alleen iets met "altijd"; het CRM kan zelf
// een vaste waarde meesturen die toevallig gelijk is aan de standaardwaarde.
check("B2e offline op de standaardwaarde zonder 'altijd': het CRM stuurt hem mee, dus offline waarde",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CLICKS", standaardwaarde: 250 }], actieMaanden: reeks("q", 5, () => 250) })?.reden === "offline_waarde");
check("B2d offline met waarde 1 per conversie is een telling",
  oordeel({ acties: [{ id: "q", type: "UPLOAD_CLICKS" }], actieMaanden: reeks("q", 5, () => 1) })?.betekenisvol === false);
check("B3 een waarde per conversie die echt varieert (orderwaarden)", (() => {
  const o = oordeel({ actieMaanden: reeks("koop", 30, (i) => [62, 88, 71, 104, 59, 93][i]) });
  return o?.betekenisvol === true && o.reden === "waarde_varieert";
})());
check("B3b 'altijd de standaardwaarde' aan: nooit variatie, ook niet als de maanden schuiven",
  oordeel({ acties: [{ id: "koop", type: "WEBPAGE", altijdStandaard: true }], actieMaanden: reeks("koop", 30, (i) => 50 + i) })?.betekenisvol === false);
check("B4 niets te lezen: onbekend (null)", waardeBetekenisvol({ campagnes: null, acties: null, actieMaanden: null }) === null);

console.log("de tegenvoorbeelden van de review (12 december 2026)");
// Max Conversion Value op een vaste waarde van 1 per lead is in feite Max Conversions: geen ROAS.
const opEen = oordeel({ campagnes: [{ kosten: 1000, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }],
  acties: [{ id: "lead", type: "WEBPAGE", standaardwaarde: 1, altijdStandaard: true }],
  actieMaanden: [{ actieId: "lead", maand: "2026-01", conversies: 10, waarde: 10 }, { actieId: "lead", maand: "2026-02", conversies: 12, waarde: 12 }] });
check("RV1 Max Conversion Value op 1 per lead: geen waardesturing, een telwaarde", opEen?.betekenisvol === false && opEen.reden === "telwaarde", JSON.stringify(opEen));
check("RV1b tROAS op een vaste leadwaarde van 50 (altijd de standaardwaarde): ook geen ROAS",
  oordeel({ campagnes: [{ kosten: 800, biedstrategie: "TARGET_ROAS" }], acties: [{ id: "l", type: "WEBPAGE", standaardwaarde: 50, altijdStandaard: true }], actieMaanden: reeks("l", 10, () => 50) })?.betekenisvol === false);
check("RV1c waardesturing zonder enige te lezen actiemaand telt nog wel (de biedstrategie alleen)",
  oordeel({ campagnes: [{ kosten: 1000, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }], actieMaanden: [] })?.reden === "waardesturing");
check("RV1d waardesturing op een echte waarde blijft waardesturing",
  oordeel({ campagnes: [{ kosten: 1000, biedstrategie: "MAXIMIZE_CONVERSION_VALUE" }], actieMaanden: reeks("koop", 30, (i) => [62, 88, 71, 104, 59, 93][i]) })?.reden === "waardesturing");
// Een ruime standaardwaarde als terugvalwaarde: echte, wisselende waarden eronder zijn geen telwaarde.
const offlineOnder = oordeel({ acties: [{ id: "deal", type: "UPLOAD_CLICKS", standaardwaarde: 1000 }],
  actieMaanden: [{ actieId: "deal", maand: "2026-01", conversies: 5, waarde: 2100 }, { actieId: "deal", maand: "2026-02", conversies: 4, waarde: 3300 }, { actieId: "deal", maand: "2026-03", conversies: 6, waarde: 1800 }] });
check("RV2 offline waarde onder de standaardwaarde (420, 825, 300 per deal bij 1000): offline waarde", offlineOnder?.betekenisvol === true && offlineOnder.reden === "offline_waarde", JSON.stringify(offlineOnder));
const dynOnder = oordeel({ acties: [{ id: "koop", type: "WEBPAGE", standaardwaarde: 100 }],
  actieMaanden: reeks("koop", 7, (i) => [70.3, 74.9, 81.6, 72.2, 78.45, 76.1][i]) });
check("RV3 een dynamische waarde onder de standaardwaarde (70 tot 82 bij 100): de waarde varieert", dynOnder?.betekenisvol === true && dynOnder.reden === "waarde_varieert", JSON.stringify(dynOnder));
check("RV3b maar wel de standaardwaarde als hoogste maand en de rest eronder (een mix): telwaarde",
  oordeel({ acties: [{ id: "f", type: "WEBPAGE", standaardwaarde: 100 }], actieMaanden: reeks("f", 10, (i) => [100, 80, 100, 60, 90, 100][i]) })?.betekenisvol === false);
// Een vaste leadwaarde die één keer is aangepast (50 naar 75, in de tag, zonder standaardwaarde): een trap.
const trap = oordeel({ acties: [{ id: "lead", type: "WEBPAGE" }],
  actieMaanden: [500, 500, 500, 625, 750, 750].map((waarde, i) => ({ actieId: "lead", maand: MAANDEN[i], conversies: 10, waarde })) });
check("RV4 een aangepaste vaste leadwaarde (50, 50, 50, 62,5, 75, 75): telwaarde", trap?.betekenisvol === false && trap.reden === "telwaarde", JSON.stringify(trap));
check("RV4b ook als de maanden in een andere volgorde binnenkomen",
  oordeel({ actieMaanden: [750, 500, 625, 500, 750, 500].map((waarde, i) => ({ actieId: "lead", maand: MAANDEN[[5, 0, 3, 1, 4, 2][i]], conversies: 10, waarde })) })?.betekenisvol === false);
check("RV4c isTrap: een niveau, twee niveaus met en zonder overgang; niet bij drie niveaus of door elkaar",
  isTrap([50, 50, 50]) && isTrap([50, 50, 75, 75]) && isTrap([50, 50, 62.5, 75, 75]) && isTrap([50, 75])
  && !isTrap([50, 62.5, 75, 90]) && !isTrap([50, 75, 50, 75]) && !isTrap([62, 88, 71, 104, 59, 93]));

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
check("K4 elke leadtaal: een bewust gekozen Beurs en Management met leadsignaal ook", kiesKanaaltaal({ heeftOmzet: true, sjabloon: "beurs", leadSignaal: true, bewust: true, waardeBetekenisvol: true }) === "leads_waarde"
  && kiesKanaaltaal({ heeftOmzet: true, sjabloon: "management", leadSignaal: true, bewust: true, waardeBetekenisvol: false }) === "leads");
check("K5 zonder leadtaal verandert niets: met omzet de omzettaal", (["standaard", "ecommerce", "lokaal"] as const).every((s) =>
  kiesKanaaltaal({ heeftOmzet: true, sjabloon: s, leadSignaal: true, bewust: true, waardeBetekenisvol: false }) === "omzet")
  && kiesKanaaltaal({ heeftOmzet: true, sjabloon: "beurs", leadSignaal: false, bewust: true, waardeBetekenisvol: false }) === "omzet");
const vijf = ["Conversies", "Omzet", "Advertentiekosten", "ROAS", "CPA"].map((label) => ({ label }));
check("K6 de tegels: leads, kosten en CPL voorop, dan conversiewaarde en ROAS",
  tegelsInTaal(vijf, "leads_waarde").map((t) => t.label).join(",") === "Leads,Advertentiekosten,CPL,Conversiewaarde,ROAS");

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
