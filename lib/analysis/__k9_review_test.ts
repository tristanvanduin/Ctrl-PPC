// K9 na de review van 17 december 2026 (op de eerste versie, "K9 maandkeuring: alleen modeltekst, zin met het woord,
// weghalen in plaats van blokkeren"). Elke sectie hoort bij een punt van die review.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__k9_review_test.ts
//
// Verzonnen getallen en namen.

import { readFileSync } from "node:fs";
import * as maandrapport from "./maandrapport";
import * as format from "./maand-v3/format";
import * as diagnosepoort from "./maand-v3/diagnosepoort";
import { analyseerMaandreeks, vindOnterechteBreuktaal } from "./maandreeks";
import { validateMonthlyAcceptance } from "./monthly-acceptance";
import { maandPlus } from "@/lib/eval/cijfercontrole";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

type BreukZin = { zin: string; woord: string };
type Ctx = { maandreeks: ReturnType<typeof analyseerMaandreeks>; breukBevestigd?: boolean; breukGedragen?: (zin: string) => boolean; vrijeBlokken?: readonly string[] };
type Haal = (md: string, ctx: Ctx) => { tekst: string; weg: BreukZin[]; kernWeg: boolean };
const mr = maandrapport as Record<string, unknown>;
const haal = mr.haalBreuktaalWeg as Haal | undefined;
const onterecht = mr.onterechteBreukzinnen as ((md: string, ctx: Ctx) => BreukZin[]) | undefined;
const inModelvelden = mr.breukInModelvelden as ((v: string[], ctx: Ctx) => BreukZin[]) | undefined;
const modelvelden = (format as Record<string, unknown>).modelveldenKlantFormat as ((i: unknown) => string[]) | undefined;
const gedragen = (diagnosepoort as Record<string, unknown>).breukZinGedragen as ((zin: string, o: unknown) => boolean) | undefined;
const geblokkeerd = mr.geblokkeerdeTekst as ((md: string, r: string[], w?: BreukZin[]) => Record<string, unknown>) | undefined;
const wegMelding = mr.breuktaalWegMelding as ((w: BreukZin[], k: boolean) => string) | undefined;
const rondWoord = mr.zinRondWoord as ((z: string, w: string, max?: number) => string) | undefined;
const STAPZIN = mr.STAP_ZONDER_VASTSTELLING as string | undefined;

// Een rustige reeks: binnen de spreiding, dus breuktaal mag niet.
const maanden = Array.from({ length: 14 }, (_, i) => maandPlus("2026-11", -13 + i));
const MAANDREEKS = analyseerMaandreeks(maanden.map((m, i) => ({ month: `${m}-01`, cost: 10000 + (i % 3) * 400, conversions: 70 + (i % 4) * 5, conversions_value: 30000 + (i % 5) * 1500 })), "2026-11");
const CTX: Ctx = { maandreeks: MAANDREEKS, breukBevestigd: false };
check("vooraf: breuktaal is hier niet toegestaan", vindOnterechteBreuktaal("Een acute breuk.", MAANDREEKS).length === 1);
const BOVEN = "<!-- berekend:samenvatting -->\n## Samenvatting\n\n- Tegen 2025-11: conversies -3%, de vergelijking loopt over een meetbreuk.\n<!-- /berekend:samenvatting -->";
const src = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");

console.log("Punt 1: de weggehaalde zin staat niet meer in het technische deel of in operating detail (de PDF)");
check("de route haalt breuktaal ook uit het technische deel", /technischBreuk = haalBreuktaalWeg\(/.test(src) && /technischMarkdown = technischBreuk\.tekst/.test(src));
check("de route haalt breuktaal ook uit operating detail", /operatingBreuk = haalBreuktaalWeg\(/.test(src) && /structured\.operating_detail\.markdown = operatingBreuk\.tekst/.test(src));
check("het technische deel wordt opgeslagen NA het weghalen", src.indexOf("technischMarkdown = technischBreuk.tekst") > 0 && src.indexOf("technischMarkdown = technischBreuk.tekst") < src.indexOf("const technischVoorOpslag"));
if (haal) {
  const operating = ["## Operating detail: step-backed rationale", "", "Step 4: Shopping", "- Conclusion: Shopping zakte van 70 naar 30 conversies, een acute breuk in de vraag.", "- Linked clusters: Geen expliciete clusterkoppeling.", ""].join("\n");
  const uit = haal(operating, CTX);
  check("de stapconclusie met breuktaal gaat uit operating detail; de kop en de rest blijven", !/acute/.test(uit.tekst) && uit.tekst.includes("## Operating detail: step-backed rationale") && uit.tekst.includes("Step 4: Shopping") && uit.tekst.includes("- Linked clusters:"), uit.tekst);
  const technisch = ["## Bijlage: de stappen", "", "<!-- berekend:beursedities -->", "| Editie | Status |", "|---|---|", "| 2026 | geen breuk |", "<!-- /berekend:beursedities -->", "", "Stap 4 zag een acute daling van 40%."].join("\n");
  const uitT = haal(technisch, { ...CTX, vrijeBlokken: ["samenvatting", "beursedities"] });
  check("in het technische deel blijft het berekende beursblok staan, de modelzin gaat weg", uitT.tekst.includes("| 2026 | geen breuk |") && !/acute daling/.test(uitT.tekst), uitT.tekst);
}

console.log("\nPunt 2a: de geblokkeerde tekst heeft de zinnen die blokkeerden");
check("de route bewaart de tekst van vóór het weghalen, met de weggehaalde zinnen", /const klantdocumentVoorK9 = structured\.deliverable_markdown;\s*\n\s*const breukWeg = haalBreuktaalWeg\(/.test(src) && /geblokkeerdeTekst\(klantdocumentVoorK9, qualityGate\.blocking_reasons, breukWeg\.weg\)/.test(src));
if (geblokkeerd) {
  const zin = { zin: "Dat is een acute breuk in de vraag, ver voorbij de negentig tekens die de melding toont, met alle cijfers erbij.", woord: "acute" };
  const g = geblokkeerd("tekst", ["AC-21"], [zin]);
  check("geblokkeerdeTekst neemt de weggehaalde zinnen volledig mee", JSON.stringify(g.breuktaal_weg) === JSON.stringify([zin]), JSON.stringify(g));
}

console.log("\nPunt 3: modeltekst in het berekende blok, en merktekens die het model overneemt");
if (onterecht) {
  check("een ander berekend blok (merktekens uit de invoer van het model) is niet vrij", onterecht("<!-- berekend:a -->\nacute breuk 5%\n<!-- /berekend:a -->", CTX).length === 1);
  check("de merktekens van de beursedities in het klantdocument zijn niet vrij", onterecht("<!-- berekend:beursedities -->\nDe editie kende een acute breuk.\n<!-- /berekend:beursedities -->", CTX).length === 1);
  check("het blok bovenaan blijft vrij", onterecht(BOVEN, CTX).length === 0);
}
check("modelveldenKlantFormat bestaat", typeof modelvelden === "function");
check("breukInModelvelden bestaat", typeof inModelvelden === "function");
if (modelvelden && inModelvelden) {
  const rij = (bron: string, ingreep: string) => ({ campagne: "Shopping Alfa", ingreep, waarom: "", verwachtEffect: "", risico: "", wanneer: "", wie: "", bron, laag: "structuur", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "" });
  const velden = modelvelden({
    acties: { rijen: [rij("stap 4", "Herstel de acute breuk in Shopping met een hoger budget"), rij("diagnose D3", "Code-ingreep")], lot: ['"Herstel de acute breuk" (Shopping Alfa): door', "D3 \"x\": toegevoegd"], geweigerd: [{ actie: "Stop hem, de campagne is ingestort", object: null, regel: "r", reden: "" }] },
    geweigerdeActies: [{ actie: "Pauzeer na de trendbreuk", object: null, regel: "r", reden: "" }],
    evaluatiepunten: [{ evaluatie: "e", evaluatieOp: "2026-12-01", voorgesteld: "Draai de crash terug", wijziging: { routering: null } }],
  });
  check("de ingreep van een aanbeveling telt als modeltekst, die van een detector niet", velden.includes("Herstel de acute breuk in Shopping met een hoger budget") && !velden.includes("Code-ingreep"), JSON.stringify(velden));
  check("de regels van de bijlage met een ingreep, de geweigerde en de voorgestelde acties tellen mee", velden.includes('"Herstel de acute breuk" (Shopping Alfa): door') && !velden.some((v) => v.startsWith("D3")) && velden.includes("Stop hem, de campagne is ingestort") && velden.includes("Pauzeer na de trendbreuk") && velden.includes("Draai de crash terug"), JSON.stringify(velden));
  const k9 = inModelvelden(velden, CTX);
  check("K9 vindt de breuktaal in die velden", k9.length === 5 && k9.some((z) => z.woord === "trendbreuk"), JSON.stringify(k9));
  check("met een bevestigde breuk niets", inModelvelden(velden, { ...CTX, breukBevestigd: true }).length === 0);
}
check("de route blokkeert op breuktaal in de modelvelden", /breukInModelvelden\(modelveldenKlantFormat\(\{ acties: actieKeuze, geweigerdeActies, evaluatiepunten \}\), k9Ctx\)/.test(src) && /breukModelvelden\.length > 0 \? \[breukModelveldenMelding\(breukModelvelden\)\]/.test(src));

console.log("\nPunt 4: tabelrij en vetgedrukte kop");
if (haal) {
  const tabel = haal([BOVEN, "", "| Campagne | Oordeel |", "|---|---|", "| Alfa | acute breuk 30% |", "| Bravo | stabiel, 12 conversies |"].join("\n"), CTX);
  check("een tabelrij met breuktaal gaat weg, de andere rijen en de kop blijven", !/acute/.test(tabel.tekst) && tabel.tekst.includes("| Bravo | stabiel, 12 conversies |") && tabel.tekst.includes("| Campagne | Oordeel |") && tabel.weg.length === 1, JSON.stringify(tabel));
  const kop = haal([BOVEN, "", "**Stap 2, Trendbreuk.** Conversies daalden 12%.", "", "**Stap 4, Shopping.** Shopping haalde 30 conversies."].join("\n"), CTX);
  check("een vetgedrukte kop met breuktaal neemt zijn alinea mee", !/Trendbreuk/.test(kop.tekst) && kop.tekst.includes("Shopping haalde 30 conversies.") && kop.weg.length === 1 && kop.weg[0].woord.toLowerCase() === "trendbreuk", JSON.stringify(kop));
}

console.log("\nPunt 5: zinsplitsing, een stap die leegloopt, en geen stapalinea zonder getal");
if (haal) {
  const oa = haal([BOVEN, "", "**Stap 2, Campagnes.** Dit komt o.a. door een acute daling van 30% in Shopping. Search hield 40 conversies."].join("\n"), CTX);
  check("'o.a.' is geen zinsgrens: de hele zin gaat weg, geen brok blijft over", !/o\.a\./.test(oa.tekst) && oa.tekst.includes("**Stap 2, Campagnes.** Search hield 40 conversies."), oa.tekst);
  const tweeRegels = haal([BOVEN, "", "Conversies daalden 30% door een", "acute daling in Shopping. Search hield 40 conversies."].join("\n"), CTX);
  check("een zin over twee regels gaat in zijn geheel weg", !/door een/.test(tweeRegels.tekst) && !/acute/.test(tweeRegels.tekst) && tweeRegels.tekst.includes("Search hield 40 conversies."), tweeRegels.tekst);
  const leeg = haal([BOVEN, "", "**Stap 2, Campagnes.** Een acute daling van 30%.", "", "**Stap 4, Shopping.** Shopping haalde 30 conversies."].join("\n"), CTX);
  check("een stap waarvan alles weg is, houdt zijn kop met de vaste stapzin", typeof STAPZIN === "string" && leeg.tekst.includes(`**Stap 2, Campagnes.** ${STAPZIN}`), leeg.tekst);
  check("en telt niet als modeltekst die overblijft", leeg.kernWeg === false && haal([BOVEN, "", "**Stap 2, Campagnes.** Een acute daling van 30%."].join("\n"), CTX).kernWeg === true);
  const zonderGetal = haal([BOVEN, "", "**Stap 2, Campagnes.** Er was een acute daling van 30%. De vraag bleef zwak.", "", "**Stap 4, Shopping.** Shopping haalde 30 conversies."].join("\n"), CTX);
  // Jury maandrun 19 december 2026, punt 3: de indruk zonder getal gaat weg, de stap niet (kop met de vaste zin).
  check("wat er van een stapalinea overblijft zonder getal, gaat weg (de regel van stapAlineas); de kop blijft met de vaste zin", !/De vraag bleef zwak/.test(zonderGetal.tekst) && zonderGetal.tekst.includes(`**Stap 2, Campagnes.** ${STAPZIN}`) && zonderGetal.tekst.includes("Shopping haalde 30 conversies."), zonderGetal.tekst);
}

console.log("\nPunt 6: K9 laat door wat de diagnosepoort draagt");
check("breukZinGedragen bestaat", typeof gedragen === "function");
if (gedragen && haal && onterecht) {
  const rood = { breukToegestaan: false, marktToegestaan: false, metingRood: true, aanbodCampagnes: ["Shopping Alfa"] };
  const ctx: Ctx = { ...CTX, breukGedragen: (zin) => gedragen(zin, rood) };
  const vermoeden = "Mogelijk is er een meetbreuk in de telling sinds 12 februari.";
  const aanbod = "Het aanbod van Shopping Alfa is ingestort, van 900 naar 60 vertoningen.";
  const los = "De vraag kende een acute breuk van 30%.";
  const md = [BOVEN, "", vermoeden, "", aanbod, "", los].join("\n");
  check("de poort draagt het vermoeden en het aanbod, niet de losse claim", gedragen(vermoeden, rood) && gedragen(aanbod, rood) && !gedragen(los, rood));
  const uit = haal(md, ctx);
  check("haalBreuktaalWeg haalt alleen de losse claim weg", uit.tekst.includes(vermoeden) && uit.tekst.includes(aanbod) && !uit.tekst.includes(los) && uit.weg.length === 1, JSON.stringify(uit.weg));
  check("en K9 telt alleen die", onterecht(md, ctx).length === 1);
  check("zonder rode meting draagt de poort het vermoeden niet", !gedragen(vermoeden, { ...rood, metingRood: false }));
}
check("de route geeft K9 de oordelen van de diagnosepoort", /breukGedragen: \(zin: string\) => breukZinGedragen\(zin, poortVoorK9\)/.test(src) && /breukGedragen: k9Ctx\.breukGedragen/.test(src));

console.log("\nPunt 7: wat de eerste test niet toetste");
if (wegMelding) {
  const w = [{ zin: "Dat was een acute breuk.", woord: "acute" }];
  check("de melding na weghalen noemt aantal, zin en woord", wegMelding(w, false) === 'K9 breuktaal binnen de spreiding: 1 zin(nen) uit de modeltekst gehaald, bv. "Dat was een acute breuk." (woord: "acute").', wegMelding(w, false));
  check("de melding bij een lege kern zegt dat er niets over is", /blijft er geen modeltekst over/.test(wegMelding(w, true)));
  const herstel = validateMonthlyAcceptance({ narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings: [], checkpointsRun: 3, stepCount: 0, expectedStepNumbers: [], rapportFouten: [], rapportHersteld: [wegMelding(w, false)] } as Parameters<typeof validateMonthlyAcceptance>[0]);
  const ac21 = herstel.criteria.find((c) => c.id === "AC-21");
  check("AC-21 slaagt na weghalen, met 'Hersteld:' in de detail", ac21?.passed === true && /Hersteld: K9 breuktaal/.test(ac21.detail), JSON.stringify(ac21));
  const blok = validateMonthlyAcceptance({ narrativeSteps: [], recommendations: [], tasks: [], coverage: [], findings: [], checkpointsRun: 3, stepCount: 0, expectedStepNumbers: [], rapportFouten: [wegMelding(w, true)] } as Parameters<typeof validateMonthlyAcceptance>[0]);
  check("een lege kern laat AC-21 falen", blok.criteria.find((c) => c.id === "AC-21")?.passed === false);
}
if (rondWoord) {
  const lang = "a".repeat(60) + " acute breuk " + "b".repeat(60);
  check("zinRondWoord: een korte zin blijft heel", rondWoord("Kort.", "acute") === "Kort.");
  check("zinRondWoord: het woord midden in een lange zin staat in de uitsnede", rondWoord(lang, "acute").includes("acute breuk") && rondWoord(lang, "acute").startsWith("…") && rondWoord(lang, "acute").endsWith("…"));
  const vooraan = "acute " + "c".repeat(120);
  check("zinRondWoord: het woord vooraan, geen beginteken", rondWoord(vooraan, "acute").startsWith("acute") && rondWoord(vooraan, "acute").endsWith("…"));
  const achteraan = "d".repeat(120) + " acute";
  check("zinRondWoord: het woord achteraan, geen eindteken", rondWoord(achteraan, "acute").endsWith("acute") && rondWoord(achteraan, "acute").startsWith("…"));
  check("zinRondWoord: het woord niet gevonden, dan het begin", rondWoord("e".repeat(120), "acute").startsWith("eee") && rondWoord("e".repeat(120), "acute").length <= 91);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
