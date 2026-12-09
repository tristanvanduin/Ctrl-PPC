// De Google-maandroute gebruikt de reparaties van de maandrun van 8 december ook echt.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maandroute_bedrading_test.ts
//
// De losse functies hebben hun eigen tests (__maandreeks, __maand_segmenten, __maandrapport). Deze
// test legt vast dat de route ze aanroept: een functie die klopt maar nergens wordt gebruikt,
// repareert niets. Hij leest de bron, zoals __fetch_failures_test dat voor google-ads.ts doet.

import { readFileSync } from "node:fs";
import { buildStep6NoDataFallback } from "@/app/api/analysis/monthly/route";
import { validateStepOutput } from "./step-validator";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

const src = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");

console.log("Jaar op jaar en de marktshift");
check("de YoY-sectie komt uit de maandtabellen (formatMaandreeksSectie)", /accountYoySection = maandreeks\.reeks\.length > 0\s*\?\s*`\\n\\n\$\{formatMaandreeksSectie\(maandreeks, typeYoy\)\}`/.test(src));
check("de marktshiftdetector krijgt de Search-impressies jaar op jaar", /yoyImpressionsDeltaFraction: zoekImpressiesYoyFractie\(typeYoy\)/.test(src));
check("de synthese (stap 13) krijgt de reeks ook", /\$\{accountYoySection\.trim\(\)\}\s*\n\$\{stapactieBlok[^\n]*\$\{strategieTabel\}\s*\n\s*\nStatussen van de stappen/.test(src));

check("stap 9 krijgt de maandreeks per campagnetype, niet alleen de land-YoY", /\$\{geoSection\}\$\{accountYoySection\}\$\{strategieTabel\}`\);/.test(src));
check("de land-YoY is gelabeld: niet voor de impressies van het account", /Land YoY Vergelijking \(uit de landentabel, niet elk campagnetype telt mee\)/.test(src));
check("de keuring krijgt de Search-impressies jaar op jaar (K12)", /zoekImpressiesYoy: zoekImpressiesYoyFractie\(typeYoy\)/.test(src));

console.log("\nPeriodes en segmenten");
check("zoektermen per maand gepagineerd (laadZoektermenMaanden), niet de onbegrensde query", /const termsRes = await laadZoektermenMaanden\(supabase, clientId/.test(src) && !/from\("ads_search_terms_monthly"\)/.test(src));
check("de MoM-claims worden nagerekend op de maandtabel", /momPerCampagne: momPerCampagne\(campaignData/.test(src));
check("apparaat- en uuracties alleen boven de segmentdrempel", /segmentAdvies: \{\s*apparaten: apparatenMetAdvies\(deviceData/.test(src) && /kostenFocusmaand: kostenPerCampagneInMaand\(campaignData/.test(src));
check("verspillende zoektermen alleen uit de focusmaand", /ads_search_terms_wasteful"\)\.select\("\*"\)\.eq\("client_id", clientId\)\.gte\("week_start"/.test(src));
check("en per term opgeteld", /verspillendeTermenInFocusmaand\(searchRes\.data/.test(src));
check("de rangorde komt uit de maandtabel", /rangordeRegel\(zonderConversies\)/.test(src));
check("geen 'top 30' boven 500 ruwe rijen meer", !/toPromptTable\(searchData\)/.test(src) && !/toPromptTable\(keywordData\)/.test(src));
check("het uurschema: alle rijen en per dag en dagdeel", /alleRijen<Record<string, unknown>>\(\(van, tot\) => supabase\.from\("ads_ad_schedule_performance"\)/.test(src) && /formatSchemaSectie\(schemaSamenvatting\(scheduleData/.test(src));
check("apparaten met de drempel", /apparaatDrempelSectie\(deviceData/.test(src));
check("geen weekclaim zonder weekdata", (src.match(/\$\{GEEN_WEEKDATA_INSTRUCTIE\}/g) ?? []).length >= 3 && /weekdataPerEntiteit: false/.test(src));

console.log("\nDatagaten");
check("stap 6 krijgt de Shopping-spend", /buildStep6NoDataFallback\(\{\s*shoppingKosten: shopping\.shopping/.test(src));
check("de dekkingsregel krijgt de ontbrekende dimensies", /dekkingsRegel\(googleNarrativeSteps, ontbrekendeDimensies\(/.test(src));
const metShopping = buildStep6NoDataFallback({ shoppingKosten: 4781.80, totaleKosten: 28758.10 });
check("stap 6 met Shopping-spend: geen 'Merchant Center koppeling', wel het aandeel", !/Merchant Center/.test(JSON.stringify(metShopping)) && /16,6%/.test(metShopping.narrative), metShopping.narrative);
const validatie = validateStepOutput(6, {
  narrative: metShopping.narrative, log_entries: metShopping.log_entries, top_3_findings: metShopping.findings,
  status: metShopping.status, actions: metShopping.actions, step_conclusion: metShopping.step_conclusion,
}, "", { availability: { step: 6, dimensions: [{ name: "Product data", available: false, rowCount: 0 }], promptNote: "Let op: Product data niet beschikbaar." } });
check("en de stapvalidatie keurt hem goed", validatie.valid, validatie.errors.join("; "));

console.log("\nAanbevelingen, keuring en telling");
check("de eindaanbevelingen komen uit de stapacties", /stapacties: \{\s*stappenZonderData: steps\.filter\(\(step\) => step\.model === "runtime-fallback"\)/.test(src));
check("de eindtekst wordt gekeurd en de uitkomst gaat naar de poort (AC-21)", /const rapportFouten = \[[\s\S]{0,200}\.\.\.keurMaandrapport\(structured\.deliverable_markdown/.test(src) && /rapportFouten,\s*\n\s*narrativeSteps: googleNarrativeSteps/.test(src));
check("de samenvatting staat bovenaan, tussen de berekend-merktekens", /\[berekendBovenaan\(\[googleDekking, samenvatting\]\), structured\.deliverable_markdown\]/.test(src));
check("7A en 7B tellen niet dubbel", !/\[\.\.\.steps, \.\.\.machineSteps\]\.reduce/.test(src) && (src.match(/runTotalen\(steps, machineSteps\)/g) ?? []).length >= 3);

console.log("\nFeitenblad en cijferpoort (blok B1)");
check("het feitenblad wordt per run gebouwd, met de valuta", /const feitenblad = bouwFeitenblad\(\{\s*focusMaand: analysisMonth,\s*valuta,/.test(src));
check("de stappen krijgen hun deel van het blad in het bericht", /const stapBericht = `\$\{message\}\$\{feitenbladVoorStap\(stepNumber\)\}/.test(src));
check("ook de herstelronde krijgt het blad", (src.match(/`\$\{message\}\$\{feitenbladVoorStap\(stepNumber\)\}`/g) ?? []).length === 2);
check("7A, 7B en stap 13 krijgen het blad", (src.match(/\$\{feitenbladVoorStap\(7\)\}/g) ?? []).length >= 3 && /\$\{feitenbladVoorStap\(13\)\}`,/.test(src));
check("verwijzingen ingevuld voor het parsen (stap, herstel, 7A, 7B, 7-herstel, 13)", (src.match(/metFeiten\(await runStep\(\{/g) ?? []).length === 6, String((src.match(/metFeiten\(await runStep\(\{/g) ?? []).length));
check("en in de checkpoints", (src.match(/\.output = vulVerwijzingenInUitvoer\(/g) ?? []).length === 2);
check("de cijferpoort op elke modelstap: de gewone stappen, de samengevoegde 7 en de synthese",
  /parsed = doorCijferpoort\(parsed\);\s*step = \{ \.\.\.step, output: stapAlsUitvoer\(parsed\) \};/.test(src)
  && /mergedParsed = doorCijferpoort\(mergedParsed\);\s*const mergedStepOutput/.test(src)
  && /const parsedConclusion = doorCijferpoort\(conclusieOngetoetst\);/.test(src));
check("de synthese gaat getoetst de eindlaag in (conclusionText)", /conclusionText: parsedConclusion\.narrative/.test(src));
check("de kern: niet te redden gaat als rapportfout naar AC-21 (niet leveren)", /const kernOordeel = beoordeelKern\(/.test(src) && /kernOordeel\.teRedden \? \[\] : \[`Cijferpoort: de kern is niet te redden/.test(src));
check("het poortrapport staat in de kwaliteitspoort", /cijferpoort: cijferpoortSamenvatting\(cijferpoortRapporten, kernOordeel\)/.test(src));
// Review B1 (GO4 #21, #59, #86): het blad rekent niet met een deel van de rijen.
check("zoekwoorden volledig geladen (laadZoekwoordenMaanden), niet de 300 duurste", /laadZoekwoordenMaanden\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(src) && !/ads_keyword_performance_monthly"\)[^\n]*\.limit\(300\)/.test(src));
check("advertentiegroepen gepagineerd (laadAdvertentiegroepenMaanden)", /laadAdvertentiegroepenMaanden\(supabase, clientId, periodStart, periodEnd\)/.test(src) && !/from\("ads_adgroup_monthly"\)/.test(src));
check("bronnen op hun limiet gaan als afgekapt naar het blad", /zetAfgekapt\("advertentie", afkappingBijLimiet\("ads_creative_performance", creativeData, 100\)\)/.test(src) && /zetAfgekapt\("doelgroep"/.test(src) && /if \(termsRes\.afgekapt\) zetAfgekapt\("zoekterm"/.test(src) && /afgekapt,\s*\n/.test(src));
check("de tabellen van de route staan op het blad (aggregate-adgroups, biedstrategie, maandreeks)", /advertentiegroepAggregatie: aggregateAdGroups\(adgroupData as never\[\], \[\]\)\.ad_group_details,\s*biedstrategieen: strategieen,\s*maandreeks,/.test(src));
const invariantPos = src.search(/if \(feitenblad\.inconsistenties\.length > 0\) \{/);
check("een inconsistent blad (R14) stopt de run vóór de eerste modelaanroep", invariantPos > 0 && invariantPos < src.indexOf("metFeiten(await runStep({") && /markProgressFailed\(supabase, \{ jobId, errorMessage: reden \}\);\s*return Response\.json\(\{ error: reden, inconsistenties/.test(src));
check("een lege stapconclusie gaat niet als lege regel naar de synthese", /if \(parsed\.step_conclusion\) conclusions\.push\(parsed\.step_conclusion\);\s*\n\s*\n\s*\/\/ W1\.3/.test(src) && /if \(mergedParsed\.step_conclusion\) conclusions\.push/.test(src));
check("melding aan de platformbeheerder bij een weggevallen kern", /if \(!kernOordeel\.teRedden && !peildatum\) \{\s*await notify\(supabase, \{\s*type: "analysis_blocked"/.test(src));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
