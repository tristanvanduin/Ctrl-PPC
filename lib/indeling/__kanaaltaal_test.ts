// De kanaaltaal van de kerncijfers: wie welke woorden ziet, en dat een klant met omzet niets merkt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__kanaaltaal_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { kiesKanaaltaal, tegelsInTaal, heeftOmzetIn, conversieWoorden } from "./kanaaltaal";
import { keuzeUitAntwoord, laatsteTwaalf, omzetVanKlant } from "./use-indeling";
import { naToepassen } from "../../components/dashboard/indelingen-bulk";
import type { ClientHistoricalData, MonthlyRecord } from "../types";
import { rapportTaal } from "../client-reports/rapport-opbouw";
import { heeftLeadSignaal, stelSjabloonVoor, voorstelInvoerUitBronnen } from "../benchmark/sjabloon-voorstel";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

console.log("de keuze van de taal");
// Besluit eigenaar 12 december 2026: een LEADtaal (Leadgen B2B, Beurs en Management met leadsignaal) met omzet
// houdt leads en CPL voorop, met conversiewaarde en ROAS alleen bij betekenisvolle waarde (__waarde_betekenisvol_test).
check("met omzet: de omzettaal, behalve een leadtaal",
  (["standaard", "lokaal", "ecommerce", null] as const)
    .every((sjabloon) => kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: false }) === "omzet")
  && (["beurs", "management"] as const).every((sjabloon) => kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: false, bewust: false }) === "omzet"));
check("met omzet en Leadgen B2B (regel of keuze): leads zonder bewezen waarde, leads met waarde als hij betekenisvol is",
  [true, false].every((bewust) =>
    kiesKanaaltaal({ heeftOmzet: true, sjabloon: "leadgen_b2b", leadSignaal: false, bewust }) === "leads"
    && kiesKanaaltaal({ heeftOmzet: true, sjabloon: "leadgen_b2b", leadSignaal: false, bewust, waardeBetekenisvol: true }) === "leads_waarde"));
check("met omzet en een BEWUST gekozen Beurs of Management met leadsignaal: de leadtaal",
  (["beurs", "management"] as const).every((sjabloon) =>
    kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: true }) === "leads"
    && kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: true, waardeBetekenisvol: true }) === "leads_waarde"));
// Review 12 december 2026 (blokkerend): een Beurs of Management die alleen uit de regels komt, met omzet, blijft
// omzet. Het leadsignaal staat bij elke klant met LinkedIn-data aan; de demo (komende beurseditie, LinkedIn met
// de standaardselectie, Google-omzet) verloor anders Omzet en ROAS.
check("met omzet en Beurs of Management uit de regels met leadsignaal: de omzettaal (de demo-invoer)",
  (["beurs", "management"] as const).every((sjabloon) =>
    kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: false }) === "omzet"
    && kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: false, waardeBetekenisvol: false }) === "omzet"
    && kiesKanaaltaal({ heeftOmzet: true, sjabloon, leadSignaal: true, bewust: false, waardeBetekenisvol: true }) === "omzet"));
{
  // De demo-invoer, door de echte keten (verzonnen cijfers): een komende beurseditie, LinkedIn-data met de
  // standaardselectie (lead-formulieren tellen mee), omzet, geen opgeslagen keuze. Beurs uit de regels.
  const invoer = voorstelInvoerUitBronnen({
    instellingen: { channel_conversion_config: null }, omzet12m: 90_000, kosten12m: 30_000, heeftLinkedIn: true,
    aankomendeBeurs: { naam: "Verzonnen beurs", datum: "2027-03-01" },
  });
  const geldt = stelSjabloonVoor(invoer);
  check("de demo-invoer: Beurs uit de regels met leadsignaal en omzet houdt Omzet en ROAS (band en PDF)",
    geldt.sjabloon === "beurs" && geldt.bron === "regel" && heeftLeadSignaal(invoer)
    && kiesKanaaltaal({ heeftOmzet: true, sjabloon: geldt.sjabloon, leadSignaal: heeftLeadSignaal(invoer), bewust: false, waardeBetekenisvol: null }) === "omzet"
    && rapportTaal({ bron: "keuze", heeftOmzet: true, invoer, waardeBetekenisvol: null }) === "omzet",
    `${geldt.sjabloon}/${geldt.bron}/${heeftLeadSignaal(invoer)}`);
}
check("nog onbekend: de omzettaal (wat er altijd stond)", kiesKanaaltaal({ heeftOmzet: null, sjabloon: "leadgen_b2b", leadSignaal: true, bewust: false }) === "omzet");
check("zonder omzet, Leadgen B2B: leads", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "leadgen_b2b", leadSignaal: false, bewust: false }) === "leads");
check("zonder omzet, Lokaal: conversies", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "lokaal", leadSignaal: true, bewust: false }) === "conversies");
check("zonder omzet, Standaard: conversies", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "standaard", leadSignaal: false, bewust: false }) === "conversies");
check("zonder omzet, nog geen sjabloon: conversies (geen Omzet € 0)", kiesKanaaltaal({ heeftOmzet: false, sjabloon: null, leadSignaal: false, bewust: false }) === "conversies");
check("Beurs volgt het leadsignaal", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "beurs", leadSignaal: true, bewust: false }) === "leads"
  && kiesKanaaltaal({ heeftOmzet: false, sjabloon: "beurs", leadSignaal: false, bewust: false }) === "conversies");
check("Management ook", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "management", leadSignaal: true, bewust: false }) === "leads");
check("een bewust gekozen E-commerce zonder omzet houdt de omzet in beeld", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "ecommerce", leadSignaal: false, bewust: true }) === "omzet");
check("E-commerce uit de regels zonder omzet: geen Omzet € 0", kiesKanaaltaal({ heeftOmzet: false, sjabloon: "ecommerce", leadSignaal: false, bewust: false }) === "conversies");
check("met omzet maakt bewust niets uit", kiesKanaaltaal({ heeftOmzet: true, sjabloon: "ecommerce", leadSignaal: false, bewust: false }) === "omzet");
check("de woorden", conversieWoorden("leads").prijs === "CPL" && conversieWoorden("conversies").prijs === "CPA" && conversieWoorden("leads_waarde").conversie === "Leads");

console.log("de tegels");
const vijf = ["Conversies", "Omzet", "Advertentiekosten", "ROAS", "CPA"].map((label, i) => ({ label, waarde: String(i) }));
const omzet = tegelsInTaal(vijf, "omzet");
check("omzettaal: dezelfde lijst, dezelfde objecten", omzet === vijf || (omzet.length === 5 && omzet.every((t, i) => t === vijf[i])));
const conv = tegelsInTaal(vijf, "conversies");
check("conversies: drie tegels zonder Omzet en ROAS", conv.map((t) => t.label).join(",") === "Conversies,Advertentiekosten,CPA");
const leads = tegelsInTaal(vijf, "leads");
check("leads: Leads, Advertentiekosten, CPL", leads.map((t) => t.label).join(",") === "Leads,Advertentiekosten,CPL");
check("met dezelfde getallen eronder", leads[0].waarde === "0" && leads[2].waarde === "4");
check("de lijst zelf blijft ongewijzigd", vijf[0].label === "Conversies" && vijf.length === 5);

console.log("heeft de klant omzet");
const maand = (month: number, revenue: number, adSpend = 100): MonthlyRecord => ({ month, conversions: 1, revenue, adSpend, weeks: [] });
const data = (maanden: MonthlyRecord[], jaar = 2026): ClientHistoricalData => ({
  clientId: "x", targetCurrentYear: { conversions: 0, revenue: 0, adSpend: 0 }, historicalYears: { 2025: [maand(12, 0)] },
  currentYearData: maanden, currentYear: jaar,
} as unknown as ClientHistoricalData);
check("geen bron geladen: onbekend", heeftOmzetIn([null, null]) === null);
check("omzet in een eerdere maand telt ook", heeftOmzetIn([[{ revenue: 0 }, { revenue: 5 }]]) === true);
check("een bron met omzet is genoeg, ook als de andere nog laadt",
  omzetVanKlant([{ data: data([maand(1, 10)]), laadt: false }, { data: null, laadt: true }]) === true);
check("geen omzet maar een bron laadt nog: onbekend (Meta kan omzet hebben)",
  omzetVanKlant([{ data: data([maand(1, 0)]), laadt: false }, { data: null, laadt: true }]) === null);
check("alles geladen zonder omzet: nee",
  omzetVanKlant([{ data: data([maand(1, 0)]), laadt: false }, { data: null, laadt: false }]) === false);
check("twaalf maanden: de laatste twaalf", laatsteTwaalf(data(Array.from({ length: 12 }, (_, i) => maand(i + 1, 10))))?.omzet === 120,
  String(laatsteTwaalf(data(Array.from({ length: 12 }, (_, i) => maand(i + 1, 10))))?.omzet));
check("zonder data: null", laatsteTwaalf(null) === null);

console.log("de opgeslagen keuze: niet te lezen is niet hetzelfde als niets gekozen");
check("200 met een keuze", keuzeUitAntwoord(true, { keuze: { sjabloon: "lokaal" }, opslag: true }) === "lokaal");
check("200 zonder keuze: niets gekozen", keuzeUitAntwoord(true, { keuze: null, opslag: true }) === null);
check("200 zonder opslag (lokaal zonder sleutels): niets gekozen", keuzeUitAntwoord(true, { keuze: null, opslag: false }) === null);
check("een 500: onbekend, dus geen balk", keuzeUitAntwoord(false, { error: "Keuze niet te lezen" }) === undefined);
check("een onleesbaar antwoord: onbekend", keuzeUitAntwoord(true, null) === undefined);
check("een onbekend sjabloon in het antwoord: onbekend", keuzeUitAntwoord(true, { keuze: { sjabloon: "nep" } }) === undefined);

console.log("de bulklijst: wat er na toepassen geldt");
const rijen = [
  { clientId: "a", naam: "A", gekozen: null, voorstel: { sjabloon: "ecommerce" as const, reden: "", bron: "regel" as const }, geldt: "ecommerce" as const },
  { clientId: "b", naam: "B", gekozen: "lokaal" as const, voorstel: { sjabloon: "leadgen_b2b" as const, reden: "", bron: "regel" as const }, geldt: "lokaal" as const },
];
const na = naToepassen(rijen, { a: "standaard", b: "leadgen_b2b" }, new Set(["a"]));
check("aangevinkt: de keuze uit het menu", na[0] === "standaard");
check("niet aangevinkt: wat er nu geldt (een eigen keuze blijft)", na[1] === "lokaal");
check("de telling komt uit op het aantal klanten", na.length === rijen.length);

console.log("de bedrading");
const wortel = join(import.meta.dirname, "..", "..");
const lees = (pad: string) => readFileSync(join(wortel, pad), "utf8");
const dashboard = lees("components/dashboard/client-dashboard.tsx");
check("de vertrouwde band krijgt de taal", /<PeriodSummary [^>]*taal=\{indeling\.taal\}/.test(dashboard));
check("de nieuwe bovenkant ook", /taal=\{indeling\.taal\}\s*\n\s*reserveerKaarten/.test(dashboard));
check("de voorstelbalk alleen met settings:write", /kanKiezen=\{!toegang\.loading && toegang\.can\("settings:write"\)\}/.test(dashboard));
// Onder de kerncijfers: de balk komt pas als alles geladen is, en erboven duwde hij de band omlaag.
const posBalkNieuw = dashboard.indexOf("{activeTab === \"dashboard\" && voorstelbalk}");
const posBalkOud = dashboard.lastIndexOf("{activeTab === \"dashboard\" && voorstelbalk}");
check("de voorstelbalk staat in beide weergaven onder de kerncijfers",
  posBalkNieuw > dashboard.indexOf("<OverzichtBovenkant") && posBalkOud > dashboard.indexOf("<PeriodSummary ") && posBalkNieuw !== posBalkOud);
check("de hook krijgt perKanaal, niet de kanalenlijst (zelfde LinkedIn-signaal als de bulklijst)", /perKanaal: blendedStand\.perKanaal,/.test(dashboard));
const boven = lees("components/dashboard/overzicht-bovenkant.tsx");
check("de bovenkant geeft hem door aan tegels, zaad en dagtegels",
  /vorm="tegels" taal=\{taal\}/.test(boven) && /<BandUitZaad zaad=\{bandZaad\} vorm="tegels" taal=\{taal\} \/>/.test(boven) && /<DagKerncijfers [^>]*taal=\{taal\}/.test(boven));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
