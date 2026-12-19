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
const bronnen = readFileSync(new URL("./maand-v3/bronnen-laden.ts", import.meta.url).pathname, "utf8");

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
// Ronde 3: via de lezer van bronnen-laden.ts (met de focusmaand als ondergrens, en alle rijen).
check("verspillende zoektermen alleen uit de focusmaand", /laadVerspillendeTermen\(supabase, clientId, periodEnd\.slice\(0, 7\), periodEnd\)/.test(src) && /ads_search_terms_wasteful"\)\.select\("\*"\)\.eq\("client_id", clientId\)\.gte\("week_start", `\$\{focusMaand\}-01`\)/.test(bronnen));
check("en per term opgeteld", /verspillendeTermenInFocusmaand\(searchRes\.data/.test(src));
check("de rangorde komt uit de maandtabel", /rangordeRegel\(zonderConversies\)/.test(src));
check("geen 'top 30' boven 500 ruwe rijen meer", !/toPromptTable\(searchData\)/.test(src) && !/toPromptTable\(keywordData\)/.test(src));
check("het uurschema: alle rijen (van het venster in de focusmaand) en per dag en dagdeel", /laadUurschema\(supabase, clientId/.test(src) && /alleRijen<Rij>\(\s*\(a, b\) => supabase\.from\("ads_ad_schedule_performance"\)/.test(bronnen) && /formatSchemaSectie\(schemaSamenvatting\(scheduleData/.test(src));
check("apparaten met de drempel", /apparaatDrempelSectie\(deviceData/.test(src));
// Besluit eigenaar (13 december 2026): met dagdata per campagne (ads_campaign_daily) een weektabel en een piekparagraaf in
// stap 1 in plaats van "er is geen weekdata"; zonder dagdata blijft de instructie. Stap 7 en 9 houden een instructie
// (geen weekdata per zoekterm of doelgroep). De nabewerking haalt alleen claims over weken zonder bron weg.
check("stap 1: de weektabel per campagne, of de instructie zonder dagdata", /\$\{weekCampagneTekst \|\| GEEN_WEEKDATA_INSTRUCTIE\}/.test(src) && /const weekCampagneTekst = weekCampagneSectie\(feitenblad, weekPerCampagne\)/.test(src));
check("stap 7 en 9: met dagdata de instructie 'alleen per campagne', anders de oude", (src.match(/\$\{weekdataPerEntiteit \? GEEN_WEEKDATA_BEHALVE_CAMPAGNE : GEEN_WEEKDATA_INSTRUCTIE\}/g) ?? []).length === 2);
check("de dagrijen per campagne komen uit ads_campaign_daily, dit jaar en vorig jaar, naar het blad", /laadCampagneDagen\(supabase, clientId, dagVan, periodEnd\)/.test(src) && /laadCampagneDagen\(supabase, clientId, addDays\(dagVan, -WEEK_JAAR_DAGEN\)/.test(src) && /weekCampagnes: weekPerCampagne,/.test(src));
check("de nabewerking kent de weken van de weektabel (claims over andere weken blijven weg)", /weekdataPerEntiteit: false, accountWeken/.test(src) && /\.\.\.weekPerCampagne\.weken, \.\.\.weekPerCampagne\.vorigJaarGedekt/.test(src));

// Review 16 december 2026 (jury 12 december): de lezers stonden klaar in bronnen-laden.ts, maar de route riep ze niet aan.
console.log("\nLezers aangesloten (plaatsingen, RSA-assets, apparaten per campagne, feedkoppeling)");
check("de plaatsingen gelezen over het venster van de dimensies, naar het blad en naar stap 12",
  /laadVideoPlaatsingen\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(src) && /plaatsingen: plaatsingData,/.test(src)
  && /plaatsingenSectie\(plaatsingData as Record<string, unknown>\[\], analysisMonth, \{ afgekapt: plaatsingRes\.afgekapt, leesfout: plaatsingRes\.leesfout, campagneTypes: feitenblad\.campagneTypes \}\)/.test(src)
  && /\$\{networkSection\}\$\{plaatsingSection\}/.test(src));
check("stap 12 valt niet terug op 'geen data' zolang er plaatsingen zijn", /checkoutData\.length === 0 && scheduleData\.length === 0 && networkData\.length === 0 && plaatsingData\.length === 0\)/.test(src));
check("de RSA-assets gelezen, naar het blad en naar stap 8",
  /laadRsaAssets\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(src) && /rsaAssets: rsaAssetData,/.test(src)
  // Jury 19 december 2026, punt 8: het RSA-blok alleen als er RSA-assets of advertenties zijn (een PMax-account krijgt de
  // assetgroepen, data-die-er-is.ts).
  && /runNarrativeStep\(8, "Creative Performance", `[^`]*\n\$\{rsaAssetData\.length > 0 \|\| creativeData\.length > 0 \? rsaAssetsSectie\(rsaAssetData as Record<string, unknown>\[\], analysisMonth, \{ afgekapt: rsaAssetRes\.afgekapt, leesfout: rsaAssetRes\.leesfout, campagneTypes: feitenblad\.campagneTypes \}\) : ""\}/.test(src));
// Review 16 december 2026, punt 9: stap 8 draait ook met alleen RSA-assets, zoals stap 12 met alleen plaatsingen.
// Jury 19 december 2026, punt 8: en ook niet zolang er PMax-assetgroepen of -assets zijn (assetSectie).
check("stap 8 valt niet terug op 'geen data' zolang er RSA-assets zijn", /if \(creativeData\.length === 0 && rsaAssetData\.length === 0 && !assetSectie\) \{\n\s*await pushNoDataFallbackStep\(buildStepNoDataFallback\(\{\n\s*stepNumber: 8,/.test(src));
// Punt 1: de beschikbaarheid van stap 12 en 8 kent de plaatsingen en de assets, op beide plekken waar hij gebouwd wordt
// (de voorbereide context en de terugval). Het gedrag zelf staat in lib/analysis/__stap12_beschikbaarheid_test.ts.
check("de beschikbaarheid krijgt de plaatsingen en RSA-assets (voorbereide context en terugval)",
  /placementData: plaatsingData as Record<string, unknown>\[\],\n\s*rsaAssetData: rsaAssetData as Record<string, unknown>\[\],\n[^]*?assetgroepData, pmaxAssetData, doelgroeplijstData, pmaxZoektermData,\n\s*goalsSection,/.test(src)
  && /searchTermData: searchData,\n\s*placementData: plaatsingData,\n\s*rsaAssetData,\n\s*assetgroepData, pmaxAssetData, doelgroeplijstData, pmaxZoektermData,\n\s*\}\)\)\.map/.test(src)
  && /from "@\/lib\/analysis\/stap12-beschikbaarheid"/.test(src) && !/function reconcileStep12Output\(/.test(src));
check("de apparaten per campagne gelezen, op het blad NAAST het account (niet in deviceData) en in stap 10",
  /laadApparatenCampagne\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(src) && /apparaten: \[\.\.\.deviceData, \.\.\.apparaatCampagneData\]/.test(src)
  && /apparatenPerCampagneSectie\(apparaatCampagneData as Record<string, unknown>\[\], analysisMonth/.test(src)
  && /apparaatDrempelSectie\(deviceData as Record<string, unknown>\[\], analysisMonth\)/.test(src) && !/apparaatDrempelSectie\([^)]*apparaatCampagneData/.test(src));
check("de feedkoppeling gelezen, naar de diagnoses (remarketing) en naar stap 9",
  /laadFeedKoppeling\(supabase, clientId\)/.test(src) && /catalogus: syncStand\.catalogus,[\s\S]{0,200}?feedKoppeling,\n\s*\}\);\n\s*koppelDiagnoses/.test(src)
  && /\$\{audienceSection\}\$\{feedKoppelingSectie\(feedKoppeling\)\}/.test(src));
check("een afgekapte lezer gaat als afgekapt naar het blad",
  /if \(plaatsingRes\.afgekapt\) zetAfgekapt\("plaatsing"/.test(src) && /if \(rsaAssetRes\.afgekapt\) zetAfgekapt\("asset"/.test(src) && /else if \(apparaatCampagneRes\.afgekapt\) zetAfgekapt\("apparaat"/.test(src)
  && /apparatenPerCampagneSectie\(apparaatCampagneData as Record<string, unknown>\[\], analysisMonth, \{ afgekapt: apparaatCampagneRes\.afgekapt, leesfout: apparaatCampagneRes\.leesfout \}\)/.test(src));
// Punt 4: een leesfout is geen afgebroken run, maar ook geen "er is geen ...": de route houdt `leesfout` bij en het blok
// zegt dan "onbekend" (bronnen-blokken.ts, getest in __bronnen_blokken_test.ts).
check("een leesfout is geen afgebroken run en wordt als leesfout doorgegeven",
  ["laadVideoPlaatsingen", "laadRsaAssets", "laadApparatenCampagne"].every((f) => new RegExp(`metLeesfout\\(${f}\\(supabase, clientId, monthsAgo\\(3\\), periodEnd\\), "`).test(src))
  && /lezing\.then\(\(r\) => \(\{ \.\.\.r, leesfout: false \}\), \(e: unknown\) => \(\{ \.\.\.leesFout\(bron\)\(e\), leesfout: true \}\)\)/.test(src));

console.log("\nDatagaten");
check("stap 6 krijgt de Shopping-spend", /buildStep6NoDataFallback\(\{\s*shoppingKosten: shopping\.shopping/.test(src));
// Sinds 11 december 2026 eerst de volledigheidscontrole (de tabellen zelf); zonder (demo, terugtest) het dimensieprofiel.
check("de dekkingsregel krijgt de ontbrekende dimensies (en de afgekapte invoer)", /dekkingsRegel\(googleNarrativeSteps, \[[\s\S]{0,200}?\.\.\.\(enrichment\.volledigheid \? ontbrekendUitVolledigheid\(enrichment\.volledigheid\.oordelen\) : ontbrekendeDimensies\(/.test(src) && /\.\.\.\(enrichedProductRes\.afgekapt \?/.test(src));
const metShopping = buildStep6NoDataFallback({ shoppingKosten: 4781.80, totaleKosten: 28758.10 });
check("stap 6 met Shopping-spend: geen 'Merchant Center koppeling', wel het aandeel", !/Merchant Center/.test(JSON.stringify(metShopping)) && /16,6%/.test(metShopping.narrative), metShopping.narrative);
const validatie = validateStepOutput(6, {
  narrative: metShopping.narrative, log_entries: metShopping.log_entries, top_3_findings: metShopping.findings,
  status: metShopping.status, actions: metShopping.actions, step_conclusion: metShopping.step_conclusion,
}, "", { availability: { step: 6, dimensions: [{ name: "Product data", available: false, rowCount: 0 }], promptNote: "Let op: Product data niet beschikbaar." } });
check("en de stapvalidatie keurt hem goed", validatie.valid, validatie.errors.join("; "));

console.log("\nAanbevelingen, keuring en telling");
check("de eindaanbevelingen komen uit de stapacties", /stapacties: \{\s*stappenZonderData: steps\.filter\(\(step\) => step\.model === "runtime-fallback"\)/.test(src));
check("de eindtekst wordt gekeurd en de uitkomst gaat naar de poort (AC-21)", /const rapportFouten = \[[\s\S]{0,400}\.\.\.keurMaandrapport\(structured\.deliverable_markdown/.test(src) && /rapportFouten,\s*\n\s*(?:rapportHersteld,\s*\n\s*)?narrativeSteps: googleNarrativeSteps/.test(src));
// Ronde 3: het klantdocument is het berekende deel plus per stap één alinea; de stappenbijlage is het technische deel.
check("de samenvatting staat bovenaan, tussen de berekend-merktekens, de stappen kort eronder", /\[berekendBovenaan\(\[googleDekking \? zonderDatabasis\(googleDekking\) : googleDekking, samenvatting\]\), stapAlineas\(/.test(src));
check("de stappenbijlage gaat naar het technische deel, vóór full opgeslagen", /technischBreuk = haalBreuktaalWeg\(nabewerkMaandrapport\(\[STAPPEN_KOP, structured\.deliverable_markdown\]/.test(src) && /technischMarkdown = technischBreuk\.tekst/.test(src) && src.indexOf('section: "technisch"') > 0 && src.indexOf('section: "technisch"') < src.indexOf('section: "full"'));
check("7A en 7B tellen niet dubbel", !/\[\.\.\.steps, \.\.\.machineSteps\]\.reduce/.test(src) && (src.match(/runTotalen\(steps, machineSteps\)/g) ?? []).length >= 3);

console.log("\nFeitenblad en cijferpoort (blok B1)");
check("het feitenblad wordt per run gebouwd, met de valuta", /const feitenblad = bouwFeitenblad\(\{\s*focusMaand: analysisMonth,\s*valuta,/.test(src));
check("de stappen krijgen hun deel van het blad in het bericht", /const stapBericht = `\$\{message\}\$\{feitenbladVoorStap\(stepNumber\)\}/.test(src));
// Twee keer in de herstelronde, en sinds 18 december één keer als bron van de cijferpoort (de eigen data van de stap).
check("ook de herstelronde krijgt het blad", (src.match(/Repair\w*UserMessage\(`\$\{message\}\$\{feitenbladVoorStap\(stepNumber\)\}`/g) ?? []).length === 2);
check("7A, 7B en stap 13 krijgen het blad", (src.match(/\$\{feitenbladVoorStap\(7\)\}/g) ?? []).length >= 3 && /\$\{feitenbladVoorStap\(13\)\}`,/.test(src));
check("verwijzingen ingevuld voor het parsen (stap, herstel, 7A, 7B, 7-herstel, 13)", (src.match(/metFeiten\(await runStep\(\{/g) ?? []).length === 6, String((src.match(/metFeiten\(await runStep\(\{/g) ?? []).length));
check("en in de checkpoints", (src.match(/\.output = vulVerwijzingenInUitvoer\(/g) ?? []).length === 2);
check("de cijferpoort op elke modelstap: de gewone stappen, de samengevoegde 7 en de synthese",
  // Sinds 18 december met de eigen data van de stap als bron (jury maandrun 18 december 2026, punt 8).
  /parsed = doorCijferpoort\(parsed, [^;]+\);\s*step = \{ \.\.\.step, output: stapAlsUitvoer\(parsed\) \};/.test(src)
  && /mergedParsed = doorCijferpoort\(mergedParsed, [^;]+\);\s*const mergedStepOutput/.test(src)
  && /const parsedConclusion = doorCijferpoort\(conclusieOngetoetst, [^;]+\);/.test(src));
// Review 18 december 2026, punt 14: de bron is alleen code-data. Geen stapconclusies (conclusions) in de bron van de synthese,
// geen running context of modeltekst in de bron van een stap.
{
  const bronnen = [...src.matchAll(/doorCijferpoort\((?:parsed|mergedParsed|conclusieOngetoetst), ([^;]+)\);/g)].map((m) => m[1]);
  check("bron: drie aanroepen met een bron (stap, samengevoegde 7, synthese)", bronnen.length === 3, JSON.stringify(bronnen));
  check("bron: geen running context of stapconclusies in een bron", bronnen.every((b) => !/runningContext|conclusions|conclusionPrior|narrative|step_conclusion/.test(b)), JSON.stringify(bronnen));
  check("bron van een stap: het eigen bericht plus zijn deel van het blad", bronnen[0] === "`${message}${feitenbladVoorStap(stepNumber)}`", bronnen[0]);
  check("bron van de synthese: alleen de strategietabel en het blad", bronnen[2] === "`${strategieTabel}${feitenbladVoorStap(13)}`", bronnen[2]);
  // De berichten van de stappen (runNarrativeStep) zijn code-data: geen running context of conclusies erin.
  const aanroepen = [...src.matchAll(/await runNarrativeStep\(\d+,/g)].map((m) => {
    const rest = src.slice((m.index ?? 0) + 1);
    const eind = rest.search(/\n {4,6}(?:await runNarrativeStep|\}\s*(?:else|$)|const |if \()/m);
    return rest.slice(0, eind < 0 ? 4000 : eind);
  });
  check("bron van een stap: de berichten van de stappen bevatten geen running context of conclusies", aanroepen.length >= 6 && aanroepen.every((a) => !/\$\{runningContext\}|\$\{conclusions/.test(a)), String(aanroepen.length));
}
// Review 18 december 2026, punt 10: afgekapte dagcijfers geven geen blok en geen meting (de laatste dagen ontbreken dan).
check("lopende maand: afgekapte dagcijfers worden leeg (geen blok, geen meting)", /if \(r\.afgekapt\) \{ logger\.warn\([^)]*geen blok en geen meting[^)]*\); return \[\] as Record<string, unknown>\[\]; \}/.test(src));
check("de synthese gaat getoetst de eindlaag in (conclusionText)", /conclusionText: parsedConclusion\.narrative/.test(src));
check("de kern: niet te redden gaat als rapportfout naar AC-21 (niet leveren)", /const kernOordeel = beoordeelKern\(/.test(src) && /kernOordeel\.teRedden \? \[\] : \[`Cijferpoort: de kern is niet te redden/.test(src));
check("het poortrapport staat in de kwaliteitspoort", /cijferpoort: cijferpoortSamenvatting\(cijferpoortRapporten, kernOordeel\)/.test(src));
// Review B1 (GO4 #21, #59, #86): het blad rekent niet met een deel van de rijen.
check("zoekwoorden volledig geladen (laadZoekwoordenMaanden), niet de 300 duurste", /laadZoekwoordenMaanden\(supabase, clientId, monthsAgo\(3\), periodEnd\)/.test(src) && !/ads_keyword_performance_monthly"\)[^\n]*\.limit\(300\)/.test(src));
check("advertentiegroepen gepagineerd (laadAdvertentiegroepenMaanden)", /laadAdvertentiegroepenMaanden\(supabase, clientId, periodStart, periodEnd\)/.test(src) && !/from\("ads_adgroup_monthly"\)/.test(src));
check("bronnen op hun limiet gaan als afgekapt naar het blad", /if \(creativeRes\.afgekapt\) zetAfgekapt\("advertentie"/.test(src) && /zetAfgekapt\("doelgroep"/.test(src) && /if \(termsRes\.afgekapt\) zetAfgekapt\("zoekterm"/.test(src) && /afgekapt,\s*\n/.test(src));
check("de tabellen van de route staan op het blad (aggregate-adgroups, biedstrategie, maandreeks)", /advertentiegroepAggregatie: aggregateAdGroups\(adgroupData as never\[\], \[\]\)\.ad_group_details,\s*biedstrategieen: strategieen,\s*maandreeks,/.test(src));
const invariantPos = src.search(/if \(feitenblad\.inconsistenties\.length > 0\) \{/);
check("een inconsistent blad (R14) stopt de run vóór de eerste modelaanroep", invariantPos > 0 && invariantPos < src.indexOf("metFeiten(await runStep({") && /markProgressFailed\(supabase, \{ jobId, errorMessage: reden \}\);\s*return Response\.json\(\{ error: reden, inconsistenties/.test(src));
check("een lege stapconclusie gaat niet als lege regel naar de synthese", /if \(parsed\.step_conclusion\) conclusions\.push\(parsed\.step_conclusion\);\s*\n\s*\n\s*\/\/ W1\.3/.test(src) && /if \(mergedParsed\.step_conclusion\) conclusions\.push/.test(src));
check("melding aan de platformbeheerder bij een weggevallen kern", /if \(!kernOordeel\.teRedden && !peildatum\) \{\s*await notify\(supabase, \{\s*type: "analysis_blocked"/.test(src));

console.log("\nDiagnoselaag en format (blok B2)");
check("de diagnoses worden na het blad gesteld en gekoppeld", /const diagnoseUitslag = stelDiagnoses\(feitenblad, \{/.test(src) && /koppelDiagnoses\(feitenblad, diagnoseUitslag\);/.test(src)
  && src.indexOf("stelDiagnoses(feitenblad") > src.indexOf("if (feitenblad.inconsistenties.length > 0)") && src.indexOf("stelDiagnoses(feitenblad") < src.indexOf("metFeiten(await runStep({"));
// Sinds pakket 1 (migratie 135) select("*"): ook client_type (wie wijzigde), zonder de kolom te noemen (datagrond).
check("de wijzigingsdetector krijgt de details uit ads_change_history (met client_type)", /\.from\("ads_change_history"\)\s*(?:\/\/[^\n]*\n\s*)*\.select\("\*"\)\s*\.eq\("client_id", clientId\)\s*\.gte\("change_datetime"/.test(src));
check("stap 1, 7, 9 en 13 krijgen de diagnoses, met hun bewijs in het blad (R9)", /const DIAGNOSE_STAPPEN = new Set\(\[1, 7, 9, 13\]\);/.test(src) && /feitregelsVoorStap\(feitenblad, stap, verplicht\)/.test(src) && /diagnoseSectie\(diagnoseRegels\(diagnoses\)\)/.test(src));
check("stap 1 en 13 krijgen de verliestabel (#40)", /const VERLIES_STAPPEN = new Set\(\[1, 13\]\);/.test(src) && /verliestabelSectie\(verliesRegels\)/.test(src));
check("de diagnosepoort draait na de cijferpoort op elke modelstap, met het blad (C8: de bredere lens)", /const diag = pasDiagnosepoortToe\(uit\.stap, diagnoses, feitenblad\);/.test(src) && /return diag\.stap;/.test(src));
// Blok C: de actiepoort kent de meting (C10), en het format krijgt de vaste vragen en de verboden acties (C9, C10).
check("C10: de actiepoort krijgt overal de rode meting", (src.match(/keurActie\([^)]*metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent \}\)/g) ?? []).length === 4 && !/keurActie\(actie, \{ campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa \}\)/.test(src));
// Blok C-d: de klantfeiten (migratie 129) gaan op het blad en hun afspraken in elke aanroep van de actiepoort.
check("C-d: de klantfeiten worden geladen en gaan op het feitenblad", /const klantfeitenRes = await leesKlantfeiten\(supabase, clientId, analyseNu\(\)/.test(src) && /klantfeiten: klantfeitenRes\.feiten,/.test(src)
  && src.indexOf("leesKlantfeiten(supabase") < src.indexOf("const feitenblad = bouwFeitenblad("));
check("C-d: de actiepoort krijgt overal de afspraken met de klant", (src.match(/keurActie\([^)]*afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent \}\)/g) ?? []).length === 4
  && /const afsprakenVoorPoort = diagnoses\.flatMap\(\(d\) => d\.afspraken \?\? \[\]\);/.test(src));
check("C-d: een doel van de klant in de klantfeiten telt als ingesteld doel", /\|\| klantfeitenRes\.feiten\.some\(\(f\) => f\.waarde\.soort === "doel"\)/.test(src));
check("C9/C10: het format krijgt de vaste vragen en de geweigerde verboden acties", /vasteVragen: diagnoseUitslag\.klantvragen \?\? \[\], geweigerdeActies(?:, kansen: kansenSectie\(kansen\))?(?:, evaluatiepunten)?(?:, lopendeMaand)? \}\)/.test(src) && /VERBODEN_ACTIEREGELS\.has\(p\.regel\)/.test(src));
check("GO7: zonder ingesteld accounttype een aanname uit de data, niet stil E-commerce (ROAS)", /if \(!accounttypeIngesteld\) \{/.test(src) && /accountType = aanname/.test(src) && /onbekendDoelenBlok\(/.test(src));
// Review B2: ingesteld is een doel of een primaire actie, niet "er is een rij"; conversieacties bekend als ze er staan.
check("GO7: accounttypeIngesteld uit de instellingen, niet uit bron !== 'geen'", /const accounttypeIngesteld = clientCtx\.accounttypeIngesteld \?\?/.test(src) && /accounttypeIngesteld,\n\s+doelenIngesteld,\n\s+conversieactiesBekend,/.test(src) && /const conversieactiesBekend = \(clientCtx\.conversieacties \?\? 0\) > 0;/.test(src));
// Review B2: één accounttype per run. De verrijking (sectortabel, stap 1) draait NA de aanname, de
// sectorbenchmark valt weg bij een rode meting zonder ingestelde sector, en de bindende feiten krijgen
// "GEEN DOEL" zonder doel.
const aannameAt = src.indexOf("accountType = aanname");
const verrijkingAt = src.indexOf("const enrichment = await buildEnrichmentContext({", src.indexOf("const diagnoseUitslag = stelDiagnoses("));
check("één accounttype per run: buildEnrichmentContext na de aanname", aannameAt > 0 && verrijkingAt > aannameAt && (src.match(/const enrichment = await buildEnrichmentContext\(\{\n\s+supabase,\n\s+clientId,\n\s+accountType,\n\s+sopType: "monthly",\n\s+analysisDate: periodEnd,\n\s+campaignData,/g) ?? []).length === 1, `${aannameAt} ${verrijkingAt}`);
check("geen sectorbenchmark bij een rode meting zonder ingestelde sector", /const sectorBenchmarkMag = sectorbenchmarkToegestaan\(\{ sectorIngesteld: sectorKeuze\.ingesteld, diagnoses \}\);/.test(src) && /if \(!sectorBenchmarkMag\) enrichment\.sectorBenchmarks = "";/.test(src) && /zonderSectorbenchmark: !sectorBenchmarkMag,/.test(src));
check("de bindende feiten weten of er een doel is (GEEN DOEL, niet OP SCHEMA tegen de prognose)", /doelIngesteld: doelIngesteldVoorStatus,/.test(src));
// Review B2 (A-07): de Auto-Apply-rijen na de focusmaand komen mee, voor elk resource_type.
check("A-07: wijzigingen na de periode met user_email, en Auto-Apply (client_type of e-mailadres) voor elk resource_type", /select\("change_datetime, campaign_name, resource_type, change_type, old_value, new_value, user_email"\)\s*\.eq\("client_id", clientId\)\s*\.in\("resource_type", \[\.\.\.W_FEIT_RESOURCES\]\)/.test(src) && /naFocusRijenRes\.data\.filter\(isAutoApply\)/.test(src));
check("GO7: goalsConfig telt niet als ingesteld doel", /const targetsIngesteld = doelenIngesteld \|\| Object\.keys\(configuredTargets\)\.length > 0;/.test(src) && !/Boolean\(clientCtx\.goalsConfig\)/.test(src));
check("het format bovenaan: acties uit de stapacties plus kandidaten, de verliesposten erbij, de stand van het account en de stapteksten (jury 18 december), met de bronstap per aanbeveling (review r11, punt 1)", /kiesActies\(\{ aanbevelingen: aanbevelingenMetBronstap\(structured\.final_sop\.recommendations, structured\.bronstap_per_aanbeveling\), diagnoses, onbesprokenVerliesposten: onbesproken, stand: accountStand, stapteksten,\s*rendement: \{ breakEven: breakEvenRoas, \.\.\.budgetRendement \},\s*productBekend: /.test(src) && /renderKlantFormat\(\{/.test(src));
// Jury maandrun 19 december 2026, verbeterpunt 2: het rendement per campagne (focusmaand uit de maandrijen, lopende maand uit
// de dagrijen die er al zijn) gaat mee, en die dagrijen worden VOOR de actiekeuze gelezen (anders is de lopende maand leeg).
check("budget omhoog: rendement per campagne uit rijen die al geladen zijn, gelezen vóór kiesActies", /const budgetRendement = budgetRendementUit\(\{ focusMaand: analysisMonth, campagneMaanden: campaignData as Record<string, unknown>\[\], dagRijen: lopendeDagRijen \}\);/.test(src) && src.indexOf("const lopendeDagRijen =") < src.indexOf("const actieKeuzeModel = kiesActies("));
check("r11-4: de campagnemaanden gepagineerd op een unieke volgorde, en een afgekapte lezing geeft geen kostenoordeel", /alleRijen<Record<string, unknown>>\(\(van, tot\) => supabase\.from\("ads_campaign_monthly"\)[^\n]*\.order\("month"\)\.order\("campaign_id"\)\.range\(van, tot\)/.test(src) && /campagneMaandenAfgekapt: /.test(src) && !/supabase\.from\("ads_campaign_monthly"\)\.select\("\*"\)\.eq\("client_id", clientId\)\.gte\("month", periodStart\)\.lte\("month", periodEnd\)\.order\("month"\),/.test(src));
check("K9 volgt de breukdetector", /breukBevestigd: breukBevestigd\(diagnoses\),/.test(src));
check("#60: de productcontext krijgt de zoekwoorden, de koppen geparst", /keywords: \[\.\.\.new Set\(keywordData\.map/.test(src) && /\.\.\.tekstLijst\(row\.headlines\)/.test(src) && !/row\.headlines as string\[\]/.test(src));
// Review B2: namen zijn routing, geen woordenschat; en SAFE_TO_EXCLUDE pas vanaf de grens van "bindend".
const productBron = src.slice(src.indexOf("keywords: [...new Set("), src.indexOf("strategicContextText:", src.indexOf("keywords: [...new Set(")));
check("#60: geen campagne- of groepsnamen in de woordenschat", productBron.length > 0 && !/campaign_name|ad_group_name/.test(productBron), productBron.slice(0, 200));
check("#60: 'niet verkocht' pas vanaf de grens van 'bindend'", /minFrasenVoorUitsluiten: PRODUCTCONTEXT_MIN_FRASEN/.test(src));
check("#60: 'bindend' alleen met een woordenlijst die groot genoeg is", /productContextOmvang\(monthlyProductContext\) >= PRODUCTCONTEXT_MIN_FRASEN\s*\? "## Bindende product-truth buckets voor zoektermen"/.test(src));

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
