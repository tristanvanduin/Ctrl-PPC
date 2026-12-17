// Test: het uurschema over twaalf maanden, geen vaste "niet beschikbaar"-zinnen, en de tekstpoort over de opgeslagen
// delen (jury maandrun 17 december 2026, fout i en verbeterpunt 8).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__uurschema_jaar_test.ts
//
// Op de basisstand laadde de maandroute alleen het uurschema van de focusmaand: met ~90 conversies over 28 blokken van
// dag en dagdeel haalde geen blok de dertig, dus "onvoldoende volume" stond bij voorbaat vast. De prompt liet het model
// letterlijk "Engagement KPI data niet beschikbaar." en "Checkout funnel data niet beschikbaar." schrijven over data die
// de Google Ads-sync nooit levert. En de tekstpoort liep alleen over het klantdocument. Verzonnen cijfers.

import { readFileSync } from "node:fs";
import { formatSchemaSectieJaar, schemaBlokkenMetAdvies, schemaSamenvatting } from "@/lib/analysis/maand-segmenten";
import { uurschemaJaarRijen, UURSCHEMA_MAANDEN } from "./bronnen-laden";
import { checkStepDataAvailability } from "@/lib/analysis/data-availability";
import { MONTHLY_V2_STEP_INSTRUCTIONS, SOP_LOG_FORMATS } from "@/lib/prompts/monthly-v2";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type R = Record<string, unknown>;
const laatsteDag = (m: string) => { const [j, mm] = m.split("-").map(Number); return new Date(Date.UTC(j, mm, 0)).toISOString().slice(0, 10); };
const MAANDEN = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(2025, 11 + i, 1)); return d.toISOString().slice(0, 7); });
// Per maand en per uur van maandag en zaterdag een cel: 0,25 conversie per uurcel in de ochtend van maandag (6 uur = 1,5
// per maand, 18 over twaalf maanden), 0,5 per uurcel op zaterdagmiddag (3 per maand, 36 over twaalf maanden).
const rijen: R[] = MAANDEN.flatMap((m) => [
  ...[6, 7, 8, 9, 10, 11].map((uur) => ({ period_start: `${m}-01`, period_end: laatsteDag(m), day_of_week: "MONDAY", hour_of_day: uur, cost: 40, conversions: 0.25, conversions_value: 10 })),
  ...[12, 13, 14, 15, 16, 17].map((uur) => ({ period_start: `${m}-01`, period_end: laatsteDag(m), day_of_week: "SATURDAY", hour_of_day: uur, cost: 30, conversions: 0.5, conversions_value: 30 })),
]);
const FOCUS = "2026-11";
const focusRijen = rijen.filter((r) => String(r.period_start).startsWith(FOCUS));

// ── Twaalf maanden: een blok haalt de drempel ───────────────────────────────
{
  check("UURSCHEMA_MAANDEN is twaalf", UURSCHEMA_MAANDEN === 12);
  const oudTotaal = { period_start: "2025-10-01", period_end: "2026-12-11", day_of_week: "SATURDAY", hour_of_day: 12, cost: 9999, conversions: 99, conversions_value: 1 };
  const jaar = uurschemaJaarRijen([...rijen, oudTotaal, { ...rijen[0], period_start: "2026-12-01", period_end: "2026-12-11" }], "2025-12", FOCUS);
  check("alleen maandrijen binnen het venster t/m de focusmaand (geen oud totaal, geen lopende maand)", jaar.length === rijen.length, String(jaar.length));
  check("de focusmaand alleen: geen enkel blok met advies (de oude stand)", schemaBlokkenMetAdvies(schemaSamenvatting(focusRijen)).size === 0);
  const blokken = schemaBlokkenMetAdvies(schemaSamenvatting(jaar));
  check("over twaalf maanden: zaterdagmiddag (36 conversies) wel, maandagochtend (18) niet", blokken.has("SATURDAY|middag 12-18") && !blokken.has("MONDAY|ochtend 6-12"), [...blokken].join(","));
  const sectie = formatSchemaSectieJaar(jaar, focusRijen, { focusMaand: FOCUS, van: "2025-12" }) ?? "";
  check("de sectie noemt het venster van twaalf maanden en de focusmaand als eigen kolom", /over 12 maanden \(2025-12 t\/m 2026-11\), met 2026-11 als eigen kolom/.test(sectie) && /conversies_2026-11/.test(sectie) && /conversies_12m/.test(sectie), sectie.slice(0, 400));
  check("de sectie zegt welk blok advies mag", /advies_toegestaan/.test(sectie) && /SATURDAY middag 12-18/.test(sectie), sectie.slice(-500));
  check("- zonder rijen over twaalf maanden: null (terugval op de focusmaand)", formatSchemaSectieJaar([], focusRijen, { focusMaand: FOCUS, van: "2025-12" }) === null);
}

// ── Geen vaste "niet beschikbaar"-zinnen ────────────────────────────────────
{
  const prompts = [...Object.values(MONTHLY_V2_STEP_INSTRUCTIONS), ...Object.values(SOP_LOG_FORMATS)].join("\n");
  check("de prompt laat het model niet meer 'Engagement KPI data niet beschikbaar.' schrijven", !/schrijf EXACT "Engagement KPI data niet beschikbaar\."/.test(prompts));
  check("de prompt laat het model niet meer 'Checkout funnel data niet beschikbaar.' schrijven", !/schrijf EXACT "Checkout funnel data niet beschikbaar\."/.test(prompts));
  const leeg: unknown[] = [];
  const basis = { keywordData: leeg, productData: leeg, searchTermData: leeg, creativeData: leeg, audienceData: leeg, countryData: leeg, networkData: leeg, scheduleData: leeg };
  const google = checkStepDataAvailability({ ...basis, deviceData: [{ device: "MOBILE", cost: 10 }], checkoutData: [] } as never);
  const stap10 = google.find((s) => s.step === 10)!, stap12 = google.find((s) => s.step === 12)!;
  check("Google-apparaatrijen zonder engagementkolommen: geen dimensie Engagement (dus geen 'niet beschikbaar' in de prompt)", !stap10.dimensions.some((d) => /engagement/i.test(d.name)) && !/Engagement/.test(stap10.promptNote), stap10.promptNote);
  check("geen checkout-data: geen dimensie Checkout", !stap12.dimensions.some((d) => /checkout/i.test(d.name)), JSON.stringify(stap12.dimensions));
  const ga4 = checkStepDataAvailability({ ...basis, deviceData: [{ device: "MOBILE", bounce_rate: null }], checkoutData: [{ step: "x" }] } as never);
  check("- een bron met engagementkolommen (leeg): de dimensie blijft, als niet beschikbaar", ga4.find((s) => s.step === 10)!.dimensions.some((d) => /engagement/i.test(d.name) && !d.available));
  check("- met checkout-data: de dimensie blijft", ga4.find((s) => s.step === 12)!.dimensions.some((d) => /checkout/i.test(d.name) && d.available));
}

// ── De maandroute: twaalf maanden in stap 12 en de tekstpoort over elke opgeslagen tekst ────────────
{
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("stap 12 krijgt de sectie over twaalf maanden", /formatSchemaSectieJaar\(scheduleRes\.jaar/.test(route));
  check("het segmentadvies rust op de twaalf maanden", /schemaBlokkenMetAdvies\(schemaSamenvatting\(\(scheduleRes\.jaar/.test(route));
  check("geen 'Geen checkout funnel data beschikbaar.' meer in de prompt", !/Geen checkout funnel data beschikbaar\./.test(route));
  check("de tekstpoort over elke opgeslagen stap", /output: bewaakOpslag\(step\.output\)/.test(route) && /output: bewaakOpslag\(mergedStepOutput\)/.test(route));
  check("de tekstpoort over technisch en structured", /technischVoorOpslag = bewaakOpslag\(/.test(route) && /section: "structured_monthly_v2",\s*output: bewaakOpslag\(JSON\.stringify\(/.test(route));
}

console.log(`uurschema over twaalf maanden en vaste zinnen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
