// Test: klantvragen tegen de eigen data (jury maandrun 17 december 2026, fout i en verbeterpunt 9).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__klantvragen_data_test.ts
//
// Op de basisstand vroeg de analyse "is er een klantenlijst (Customer Match)?" terwijl ads_user_lists drie klantenlijsten
// telde; "Zitten alle producten uit de feed in een Shopping-campagne? Dat is in onze data niet te zien" terwijl de
// catalogus het aantal producten in geen campagne mat; en "Welke conversieacties tellen als lead en welke als verkoop?"
// zonder de verhouding die de data al gaf. Verzonnen namen en aantallen.

import { bouwFeitenblad, type FeitenInvoer } from "./feitenblad";
import { koppelDiagnoses, stelDiagnoses } from "./diagnose";
import { FEEDVRAAG_BUITEN, leadsPerVerkoop, leadVerkoopVraag } from "./detectoren-blok-c-data";
import { grensAdvies, NIEUWE_KLANTEN_VRAAG, NIEUWE_KLANTEN_VRAAG_MET_LIJST, telKlantenlijsten } from "./detectoren-sync-stand";
import { diagnoseContext as ctx, lfBlokCInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const maak = (invoer: FeitenInvoer, extra: Parameters<typeof ctx>[0] = {}) => {
  const blad = bouwFeitenblad(invoer);
  const u = stelDiagnoses(blad, ctx(extra));
  koppelDiagnoses(blad, u);
  return { blad, D: u.diagnoses };
};

// ── Leads per verkoop ───────────────────────────────────────────────────────
{
  const rij = (month: string, conversion_action_name: string, conversions: number, conversions_value: number, campaign_name = "Zoek Alfa"): R => ({ month: `${month}-01`, conversion_action_name, campaign_name, conversions, conversions_value });
  const rijen: R[] = [
    // Juni: alleen leads, geen verkoop (telt niet mee in het venster).
    rij("2026-06", "Chatgesprek", 30, 600), rij("2026-06", "Belverzoek", 20, 0),
    // Juli t/m oktober: leads en verkopen (verkopen verdeeld over twee campagnes in juli).
    rij("2026-07", "Chatgesprek", 20, 400), rij("2026-07", "Belverzoek", 12, 0), rij("2026-07", "Telefoonverkoop", 1, 4000), rij("2026-07", "Telefoonverkoop", 1, 3000, "Zoek Beta"),
    rij("2026-08", "Chatgesprek", 18, 360), rij("2026-08", "Belverzoek", 10, 0), rij("2026-08", "Telefoonverkoop", 3, 15000),
    rij("2026-09", "Chatgesprek", 15, 300), rij("2026-09", "Belverzoek", 9, 0), rij("2026-09", "Telefoonverkoop", 2, 9000),
    // Een verkoopactie zonder waarde telt niet als verkoop (dan is het geen bewezen order).
    rij("2026-10", "Online order", 4, 0), rij("2026-10", "Chatgesprek", 4, 80),
  ];
  const l = leadsPerVerkoop(rijen, "2026-11");
  check("leads per verkoop: alleen de maanden met verkopen (juli t/m september), juni niet", !!l && l.van === "2026-07" && l.tot === "2026-09" && l.verkopen === 7 && l.leads === 84 && l.perVerkoop === 12, JSON.stringify(l));
  const vraag = leadVerkoopVraag(l);
  check("de vraag noemt de berekende verhouding en vraagt alleen om bevestiging", /ongeveer 12 leads per verkoop/.test(vraag) && /juli 2026 t\/m september 2026/.test(vraag) && /Klopt dat ongeveer/.test(vraag) && /"Telefoonverkoop"/.test(vraag), vraag);
  check("- zonder verkoopactie: null en de open vraag van vóór", leadsPerVerkoop(rijen.filter((r) => r.conversion_action_name !== "Telefoonverkoop"), "2026-11") === null && /Welke conversieacties tellen als lead en welke als verkoop/.test(leadVerkoopVraag(null)));
  check("- één maand met verkopen is te weinig", leadsPerVerkoop(rijen.filter((r) => String(r.month).startsWith("2026-08")), "2026-11") === null);
}

// ── Customer Match ──────────────────────────────────────────────────────────
{
  const lijsten: R[] = [{ type: "CRM_BASED", name: "Klantenlijst A" }, { type: "CRM_BASED", name: "Klantenlijst B" }, { type: "REMARKETING", name: "Bezoekers 30d" }];
  check("telKlantenlijsten: twee CRM-lijsten; null zonder meting", telKlantenlijsten(lijsten) === 2 && telKlantenlijsten(null) === null && telKlantenlijsten([]) === 0);
  const met = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "nu", ordersMetRemarketing: true, klantenlijsten: 2 });
  check("+ met klantenlijsten: geen vraag naar Customer Match", met.vragen.includes(NIEUWE_KLANTEN_VRAAG) && !met.vragen.some((v) => /Customer Match|klantenlijst/.test(v)), met.vragen.join(" | "));
  check("+ en de actie zegt dat de lijsten er zijn", /2 klantenlijsten in het account/.test(met.kandidaten[0]?.waaromNuZo ?? "") && !/zonder een klantenlijst/.test(met.kandidaten[0]?.risico ?? ""), JSON.stringify(met.kandidaten[0]));
  const zonder = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "nu", ordersMetRemarketing: true, klantenlijsten: 0 });
  check("- zonder klantenlijsten: de vraag naar Customer Match blijft", zonder.vragen.includes(NIEUWE_KLANTEN_VRAAG_MET_LIJST));
  const onbekend = grensAdvies({ videoSignaal: false, bekendheidsdoel: null, nieuweKlanten: null, wanneer: "nu", ordersMetRemarketing: true });
  check("- niet gemeten: de vraag blijft", onbekend.vragen.includes(NIEUWE_KLANTEN_VRAAG_MET_LIJST));
}

// ── De feedvraag ────────────────────────────────────────────────────────────
{
  const catalogus: R[] = [
    { item_id: "a", status: "ELIGIBLE", custom_label_0: "top", impressions: 100 },
    { item_id: "b", status: "NOT_ELIGIBLE", issues: "not_eligible_in_any_campaign", impressions: 0 },
  ];
  const met = maak(lfBlokCInvoer({ catalogus }), { productdata: { shoppingRijen: 0, mislukt: true } }).D.find((d) => d.detector === "productdata");
  check("+ de catalogus meet de producten in geen campagne: geen vraag 'vallen er producten buiten?'", !!met && !met.gevolgen.vragen.includes(FEEDVRAAG_BUITEN), JSON.stringify(met?.gevolgen.vragen));
  const metRijen = maak(lfBlokCInvoer({ catalogus }), { productdata: { shoppingRijen: 10, mislukt: false } }).D.find((d) => d.detector === "productdata");
  check("+ ook met productrijen", !!metRijen && !metRijen.gevolgen.vragen.includes(FEEDVRAAG_BUITEN), JSON.stringify(metRijen?.gevolgen.vragen));
  const zonder = maak(lfBlokCInvoer(), { productdata: { shoppingRijen: 0, mislukt: true } }).D.find((d) => d.detector === "productdata");
  check("- zonder catalogus blijft de vraag", !!zonder && zonder.gevolgen.vragen.includes(FEEDVRAAG_BUITEN));
}

console.log(`klantvragen tegen de eigen data: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
