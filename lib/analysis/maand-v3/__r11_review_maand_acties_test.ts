// Test: de review van ronde 11 op de maandacties en de klantversie (19 december 2026). Elke regel heeft het tegenvoorbeeld
// van de vorige ronde (__jury_1218_maand_acties_test.ts blijft ongewijzigd groen) en het nieuwe tegenvoorbeeld uit de review,
// in de vorm van alle drie de accounts van de jury. Alle namen en cijfers zijn verzonnen (.example).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__r11_review_maand_acties_test.ts

import { readFileSync } from "node:fs";
import * as F from "./format";
import * as R from "./actieregels";
import * as K from "./kansen";
import { accountStandUit, isCampagnenaam, merkVanTerm, toetsActieOpStand } from "./accountstand";
import { meetfixActies } from "./meting-lichten";
import { doelRichting, routeVoor } from "@/lib/analysis/maand-aanbevelingen";
import { samenvattingVan } from "@/lib/eval/analyse-rubric";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import type { FinalSopRecommendation } from "@/lib/analysis/monthly-structured";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${String(detail).slice(0, 400)}`); }
}

// ── Drie verzonnen accounts in de vorm van de jury ────────────────────────────
// A (meubels, Search en Shopping, merk "Alfexa" met eigen campagnes, catalogus met "Omegaleer"):
const A_SHOP = "Winkel | Alfexa - NL | Mrt 2019";
const A_ZOEK = "Zoek - Alfexa - Lijn [Breed] 2024";
const A_NIEUW = "Zoek - Alfexa - Lijn [Stoel Exact] Dec 2026";     // nieuw op 1 december, aan, 0 kosten in november
const A_REMARK = "Remarketing #3";                                               // op 16 december weer aangezet, 0 kosten
const A_TCPA = "Zoek - Omegaleer [Onderin] Hoge conversie";                     // tCPA 120
// B (buitenleven, PMax per merk en Search):
const B_PMAX = "Betaflam - PMax - Alleen feed - tROAS 7.2";                     // doel 5
const B_ZOEK = "Zoek - Steen & Gas Vuurschalen.example";
const B_ORI = "Regio - Zoek - Betaflam (Vuurtafels) - tROAS 3.1";
const B_POLY = "Gammawood - PMax - Alleen feed - tROAS 8";
// C (webshop, merk alleen in de catalogus):
const C_PMAX = "Verkoop-PMax-Camp.example";

const meta = [
  { campaign_name: A_SHOP, campaign_type: "SHOPPING", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: A_ZOEK, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: A_NIEUW, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: A_REMARK, campaign_type: "DEMAND_GEN", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: A_TCPA, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: "120" },
  { campaign_name: B_PMAX, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "5" },
  { campaign_name: B_ZOEK, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: null },
  { campaign_name: B_ORI, campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: "5.5" },
  { campaign_name: B_POLY, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "7" },
  { campaign_name: C_PMAX, campaign_type: "PERFORMANCE_MAX", serving_status: "SERVING", bidding_strategy_target: "6" },
  { campaign_name: "Oud zonder status.example", campaign_type: "SEARCH", serving_status: "", bidding_strategy_target: null },
];
const kosten: Record<string, number> = { [A_SHOP]: 3000, [A_ZOEK]: 7400, [A_NIEUW]: 0, [A_REMARK]: 0, [A_TCPA]: 2600, [B_PMAX]: 18000, [B_ZOEK]: 16000, [B_ORI]: 6300, [B_POLY]: 1300, [C_PMAX]: 1500, "Oud zonder status.example": 0 };
const maanden = Object.entries(kosten).map(([campaign_name, cost]) => ({ month: "2026-11-01", campaign_name, cost, campaign_status: "ENABLED" }));
const catalogus = [{ brand: "Omegaleer" }, { brand: "Deltakids" }];
const stand = accountStandUit({ focusMaand: "2026-11", meta, campagneMaanden: maanden, catalogus });
const toets = (campagne: string, ingreep: string, recentAan: string[] = []) => toetsActieOpStand({ campagne, ingreep }, stand, { recentAan });
const diag = (over: Partial<Diagnose> & Pick<Diagnose, "id" | "detector" | "uitkomst" | "label">): Diagnose => ({
  regel: "X", toelichting: "", bewijs: [], zekerheid: "middel", gevolgen: { verboden: [], verplicht: [], vragen: [], kandidaatActies: [] }, ...over,
});

console.log("1. de reden uit de stap: in productie zonder nagemaakte bronstap");
{
  const stapteksten = [
    { stepNumber: 1, tekst: "Het account liep in november terug. [Databasis: 13 maanden]" },
    { stepNumber: 9, tekst: "Het product Bank Alfa.example zakte naar een ROAS van 2,41 (was 8,7) in de doelgroepcampagne." },
  ];
  // De aanbeveling zoals de route haar vóór de reparatie kreeg: zonder bronstap.
  const zonder = R.stapzinMetStap(B_POLY, "Zet 'Bank Alfa.example' in een eigen assetgroep", undefined, stapteksten);
  check("1a zonder bronstap: de zin uit een stap die het product noemt, met de stap erbij", !!zonder && zonder.stap === 9 && /2,41/.test(zonder.zin), JSON.stringify(zonder));
  check("1a tegenvoorbeeld (vorige ronde): met bronstap eerst de eigen stap", R.stapzinMetStap(B_POLY, "Zet 'Bank Alfa.example' in een eigen assetgroep", 9, stapteksten)?.stap === 9);
  check("1a tegenvoorbeeld: een object dat geen stap met een getal noemt, heeft geen reden", R.stapzinMetStap("Campagne Zonder.example", "Verhoog het budget", undefined, stapteksten) === null);
  const rec = (object: string, handeling: string, bronstap?: number): FinalSopRecommendation & { bronstap?: number } => ({ ...(bronstap ? { bronstap } : {}), route: "recovery", object, handeling, doel: "d", meet_via: "m", voorwaarde: "", beslisregel: "", risico: "r" });
  const k = F.kiesActies({ aanbevelingen: [rec(B_POLY, "Zet 'Bank Alfa.example' in een eigen assetgroep met een eigen doel")], diagnoses: [], stapteksten });
  check("1b kiesActies zonder bronstap: de actie blijft, met de reden uit stap 9 (niet 'Advies uit de stappen')", k.rijen.length === 1 && /2,41/.test(k.rijen[0].waarom) && /^Stap 9:/.test(k.rijen[0].waaromNuZo) && !/Advies uit de stappen/.test(k.rijen[0].waarom), JSON.stringify(k.rijen[0] ?? k.lot));
  const k2 = F.kiesActies({ aanbevelingen: [rec("Campagne Zonder.example", "Verhoog het budget van Campagne Zonder.example")], diagnoses: [], stapteksten });
  check("1b tegenvoorbeeld (vorige ronde): zonder enige reden blijft de actie weg", k2.rijen.length === 0 && k2.lot.some((l) => /geen reden/.test(l)), k2.lot.join(" | "));
  // De route geeft de bronstap door: monthly-structured zet hem ernaast, de route legt hem terug.
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("1c de route geeft kiesActies de aanbevelingen MET bronstap", /kiesActies\(\{ aanbevelingen: aanbevelingenMetBronstap\(structured\.final_sop\.recommendations, structured\.bronstap_per_aanbeveling\)/.test(route));
}

console.log("2. merk uitsluiten: campagnenamen en merk plus aanvulling");
{
  // A: een campagnenaam tussen aanhalingstekens is geen uitsluitingsterm (de zin bleef "... uitsluitingszoekwoord in").
  const a = toets(A_SHOP, `Voeg 'goedkope bank' en 'woonwarenhuis' toe als uitsluitingszoekwoord in '${A_SHOP}'`);
  check("2a A: campagnenaam tussen aanhalingstekens: de actie gaat ongeschonden door", a.soort === "door", JSON.stringify(a));
  check("2a isCampagnenaam herkent de naam, niet een gewone term", isCampagnenaam(A_SHOP, stand) && !isCampagnenaam("goedkope bank", stand));
  // B: "zodat '<campagne>' het verkeer krijgt" werd "zodat het verkeer krijgt".
  const b = toets(B_ZOEK, `Sluit 'gas vuurtafel' uit in '${B_ZOEK}' zodat '${B_ORI}' het verkeer krijgt`);
  check("2b B: de campagnenaam in 'zodat ... het verkeer krijgt' blijft staan", b.soort === "door", JSON.stringify(b));
  // Merk plus aanvulling: door, met een notitie; uit de campagnenamen (A, B) en uit de catalogus (C) hetzelfde.
  for (const [naam, campagne, term] of [
    ["A merk uit campagnenaam", A_ZOEK, "alfexa italia"], ["A merk uit campagnenaam (vacatures)", A_ZOEK, "alfexa vacatures"],
    ["B merk plus onderdelen", B_ZOEK, "gammawood vervangende onderdelen"], ["B merk plus onderdelen (2)", B_ZOEK, "betaflam onderdelen"],
    ["C merk uit de catalogus", C_PMAX, "deltakids vacatures"],
  ] as const) {
    const u = toets(campagne, `Sluit '${term}' uit (phrase)`);
    check(`2c ${naam}: '${term}' gaat door, met een notitie`, u.soort === "door" && !!(u as { notitie?: string }).notitie, JSON.stringify(u));
  }
  // Tegenvoorbeelden van de vorige ronde: alleen het merk (ook verschreven) blijft geweigerd, beide bronnen.
  check("2d tegenvoorbeeld: alleen het merk uit de campagnenaam ('alfexa') wordt geweigerd", toets(A_ZOEK, "Sluit 'alfexa' uit (exact)").soort === "weg");
  check("2d tegenvoorbeeld: een verschreven merk uit de catalogus ('omegaler') wordt geweigerd", toets(A_ZOEK, "Sluit 'omegaler' uit (exact)").soort === "weg");
  check("2d tegenvoorbeeld: alleen het merk uit de catalogus ('deltakids') wordt geweigerd", toets(C_PMAX, "Sluit 'deltakids' uit (exact)").soort === "weg");
  check("2d merkVanTerm kijkt naar de hele term", merkVanTerm("betaflam", stand) !== null && merkVanTerm("betaflam onderdelen", stand) === null);
  // Geen woorden uit de namen van één account in de uitzonderingen: 'vuurschalen' is geen merk omdat de naam meer woorden heeft.
  check("2e tegenvoorbeeld: een thema uit een campagnenaam ('vuurschalen') is geen merk", toets(B_PMAX, "Sluit 'vuurschalen' uit als zoekterm").soort === "door");
  const kiesNotitie = F.kiesActies({ aanbevelingen: [{ route: "containment", object: A_ZOEK, handeling: "Sluit 'alfexa vacatures' uit (phrase)", doel: "d", meet_via: "m", voorwaarde: "", beslisregel: "", risico: "r" }], diagnoses: [], stand });
  check("2f kiesActies: de actie blijft, de notitie staat in het lot", kiesNotitie.rijen.length === 1 && kiesNotitie.lot.some((l) => /blijft, .*eigen merk/.test(l)), kiesNotitie.lot.join(" | "));
}

console.log("3. geen kosten in de focusmaand: alleen als de campagne niet aan staat");
{
  check("3a A: nieuw op 1 december, aan, 0 kosten in november: een evaluatie gaat door", toets(A_NIEUW, "Evalueer de nieuwe campagne vanaf 15 januari en verhoog het budget naar 60 als de CPA onder 120 ligt").soort === "door");
  check("3a A: Remarketing #3 weer aan, 0 kosten: een doelgroep toevoegen gaat door", toets(A_REMARK, "Voeg de doelgroep winkelwagenverlaters 30 dagen toe aan Remarketing #3").soort === "door");
  check("3b tegenvoorbeeld: status onbekend en 0 kosten: weg", (toets("Oud zonder status.example", "Verhoog het dagbudget met 20%") as { regel?: string }).regel === "geen_kosten_focusmaand");
  check("3b ... maar wel door als de wijzigingsdiagnose hem net aanzette", toets("Oud zonder status.example", "Verhoog het dagbudget met 20%", ["Oud zonder status.example"]).soort === "door");
  check("3c tegenvoorbeeld (vorige ronde): niet aan in de laatste sync blijft weg", toetsActieOpStand({ campagne: "Weg.example", ingreep: "Verhoog het budget" }, accountStandUit({ focusMaand: "2026-11", meta, campagneMaanden: [...maanden, { month: "2026-11-01", campaign_name: "Weg.example", cost: 50, campaign_status: "PAUSED" }] })).soort === "weg");
  const uitStand = accountStandUit({ focusMaand: "2026-11", meta: [...meta, { campaign_name: "Herstart.example", campaign_type: "SEARCH", serving_status: "SERVING", bidding_strategy_target: null }], campagneMaanden: [...maanden, { month: "2026-10-01", campaign_name: "Herstart.example", cost: 20, campaign_status: "PAUSED" }] });
  check("3c tegenvoorbeeld (vorige ronde): nu aan, maar in de periode als laatste gepauzeerd en 0 kosten: weg", toetsActieOpStand({ campagne: "Herstart.example", ingreep: "Verhoog het dagbudget" }, uitStand).soort === "weg");
  check("3c ... tenzij de wijzigingen de herstart zien", toetsActieOpStand({ campagne: "Herstart.example", ingreep: "Verhoog het dagbudget" }, uitStand, { recentAan: ["Herstart.example"] }).soort === "door");
  const loopt = K.lopendeCampagnes({ focusMaand: "2026-11", campagnes: maanden, campagneMeta: meta });
  check("3d kansen: dezelfde regel (aan met 0 kosten loopt; status onbekend met 0 kosten niet)", loopt(A_NIEUW) && loopt(A_REMARK) && !loopt("Oud zonder status.example"));
  const wijz = diag({ id: "D7", detector: "wijzigingen", uitkomst: "oranje", label: "eigen wijzigingen", recent: { nieuweCampagnes: [], gewijzigd: [], evaluatieVanaf: "", perCampagne: [{ campagne: "Oud zonder status.example", datum: "2026-12-16", soorten: ["status van gepauzeerd naar aan"], verkeerVanaf: "30 december 2026", conversiesVanaf: "", voorbij: false }] } });
  check("3e recentAangezet leest 'naar aan' en 'nieuw: ' uit de wijzigingsdiagnose", F.recentAangezet([wijz]).includes("Oud zonder status.example"));
}

console.log("4. een afgekapte lezing van de maandcijfers is geen bewijs van 0 kosten");
{
  const af = accountStandUit({ focusMaand: "2026-11", meta, campagneMaanden: maanden.filter((m) => m.campaign_name !== "Oud zonder status.example"), campagneMaandenAfgekapt: true });
  check("4a afgekapt: kostenFocus null voor elke campagne", af.campagnes.every((c) => c.kostenFocus === null));
  check("4a afgekapt: dus geen weigering op kosten", toetsActieOpStand({ campagne: "Oud zonder status.example", ingreep: "Verhoog het dagbudget" }, af).soort === "door");
  check("4b tegenvoorbeeld: niet afgekapt telt 0 als 0", stand.campagnes.find((c) => c.naam === "Oud zonder status.example")?.kostenFocus === 0);
}

console.log("5. de klantzin houdt de kanttekening");
{
  const jaar = "Tegen 2025-11: conversies -21,4%, kosten +6,2%, impressies -55,1%; de grootste daling in impressies zit in DISPLAY, in conversies in SHOPPING (61,2 naar 23,8), in kosten in SEARCH (12.345 naar 9.876), in klikken in PERFORMANCE_MAX (4.321 naar 3.210) (kanttekening: in deze periode zit een meetbreuk in de conversies: lees de verandering in conversies niet als echte daling, de oorzaak ligt in de meting).";
  const z = F.klantZin(jaar, F.KLANTVERSIE_MAX_REGEL);
  check("5a een lange jaarregel: de kanttekening blijft (of de hele regel valt weg)", z === null || /kanttekening/.test(z), String(z));
  check("5a andere haakjesgroepen gaan eerst", z !== null && !/12\.345 naar 9\.876/.test(z) && z.length <= F.KLANTVERSIE_MAX_REGEL, String(z));
  const lang = `2026-11: kosten 21.000, 71,3 conversies (kanttekening: het aantal is nu niet betrouwbaar, lees het als richting; ${"de verkopen komen per upload binnen en de upload is mogelijk nog niet compleet, ".repeat(4)}) en een reeks die niet te lezen is.`;
  check("5b past het niet met de kanttekening, dan valt de regel heel weg", F.klantZin(lang, F.KLANTVERSIE_MAX_REGEL) === null, String(F.klantZin(lang, F.KLANTVERSIE_MAX_REGEL)));
  const kv = F.klantversieMetRegels({ samenvatting: [`- ${lang}`, "- Korte regel."], acties: [], vragen: [] });
  check("5b ... en staat dan niet als getoond: de Samenvatting houdt hem heel", !kv.getoond.includes(`- ${lang}`) && !kv.tekst.includes("71,3 conversies"));
  check("5c tegenvoorbeeld (vorige ronde): een groep zonder kanttekening mag eruit", F.klantZin(`Een regel met een lange uitleg ${"(een toelichting die niet nodig is op pagina één)"} en verder ${"niets bijzonders ".repeat(14)}.`, 300) !== null);
}

console.log("6. de meetfix in de piek: stap 1 alleen herstel");
{
  const basis: KandidaatActie = { object: "Conversiemeting (account)", ingreep: "Primaire conversieacties nalopen: één leidende aankoopactie, en acties die geen aankoop zijn uit de kolom Conversies", waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "x", laag: "meting", waaromNuZo: "z", conflicten: [], bijSucces: "s", bijMislukking: "m", bewijs: [] };
  const piek = meetfixActies(basis, { naPiek: "30 december 2026", vandaag: "2026-12-18", herstelIngreep: "De tag en de primaire conversieacties nalopen (welke acties meetellen en of ze vuren); nog niets wijzigen aan welke acties primair tellen", primairAanvulling: ", en acties die geen aankoop zijn (winkelwagen, bekeken pagina's) uit de kolom Conversies" });
  check("6a stap 1 (nu) wijzigt niet wat primair telt, en zegt dat ook", piek[0].wanneer === "nu" && !/uit de kolom Conversies|scheiden/.test(piek[0].ingreep) && /verandert niet welke acties primair tellen/.test(piek[0].risico), piek[0].ingreep);
  check("6a 'uit de kolom Conversies' staat in stap 3, na de piek", /uit de kolom Conversies/.test(piek[2].ingreep) && /na de piek/.test(piek[2].wanneer), `${piek[2].ingreep} | ${piek[2].wanneer}`);
  const oud = meetfixActies(basis, { naPiek: null, vandaag: "2026-12-10" });
  check("6b tegenvoorbeeld (vorige ronde): zonder de nieuwe velden de oude drie stappen", oud.length === 3 && oud[0].ingreep === basis.ingreep && /na 14 dagen/.test(oud[2].wanneer));
  const src = readFileSync("lib/analysis/maand-v3/diagnose.ts", "utf8");
  check("6c diagnoseMeting geeft de meetfix het herstel apart", /herstelIngreep: herstelNu, primairAanvulling \}\)/.test(src) && /meetfixActies\(herstel, \{ naPiek/.test(src));
}

console.log("7 en 8. de richting en het getal van een doel staan in hetzelfde zinsdeel");
{
  check("7a 'verhoog het budget en verlaag de tROAS': opschalen", routeVoor("Verhoog het dagbudget met 20% en verlaag de tROAS naar 4") === "controlled scale");
  check("7a omgekeerde volgorde: ook opschalen", routeVoor("Verlaag de tROAS naar 4 en verhoog het dagbudget met 20%") === "controlled scale");
  check("7b tegenvoorbeeld (vorige ronde): 'verhoog de tROAS' blijft afschalen", routeVoor("Verhoog de tROAS van Campagne.example naar 6") === "containment");
  check("7b 'verlaag het budget en verhoog de tROAS': afschalen", routeVoor("Verlaag het dagbudget met 10% en verhoog de tROAS naar 6") === "containment");
  check("7c tCPA: lager doel is afschalen, ook met budget erbij", routeVoor("Verhoog het budget met 10% en verlaag de tCPA naar 150") === "containment");
  check("7d het werkwoord ervoor geldt voor een doelterm zonder eigen werkwoord", doelRichting("Verhoog het budget en de tROAS", /\btroas\b/i) === "omhoog");
  check("8a 'budget naar 5% minder en houd de tROAS op 5': niet 'doel al gelijk'", toets(B_PMAX, "Verlaag het dagbudget naar 5% minder en houd de tROAS op 5").soort === "door");
  check("8a A: tCPA 120 en 'budget naar 120': niet 'doel al gelijk'", toets(A_TCPA, "Verhoog het dagbudget naar 120 en houd de tCPA zoals hij is").soort === "door");
  check("8b tegenvoorbeeld (vorige ronde): 'verhoog de tROAS naar 5' op doel 5 blijft weg", toets(B_PMAX, "Verhoog de tROAS naar 5.00x").soort === "weg");
  check("8b tegenvoorbeeld: 'verlaag de tCPA naar 120' op doel 120 blijft weg", toets(A_TCPA, "Verlaag de tCPA naar 120").soort === "weg");
}

console.log("9. ontdubbelen op de hoofdvraag");
{
  const feed = "Staan GTIN of MPN en custom labels (bijvoorbeeld marge, prijsklasse of bestseller) in de productfeed? Wij lezen Merchant Center niet.";
  const waarde = "Bevat de gemeten verkoopwaarde alle verkopen die uit de advertenties komen (ook telefonisch en offline), en welke brutomarge geldt echt?";
  const marge = "Welke brutomarge zit er gemiddeld op een verkoop?";
  const kvr = F.kiesVragen([diag({ id: "D9", detector: "budget", uitkomst: "oranje", label: "x", gevolgen: { verboden: [], verplicht: [], vragen: [marge, feed, waarde], kandidaatActies: [] } })], []);
  check("9a de feedvraag en de vraag naar de verkoopwaarde blijven naast de margevraag", kvr.vragen.includes(feed) && kvr.vragen.includes(waarde) && kvr.vragen.includes(marge), kvr.vragen.join(" | "));
  const dubbel = F.kiesVragen([diag({ id: "D9", detector: "budget", uitkomst: "oranje", label: "x", gevolgen: { verboden: [], verplicht: [], vragen: [marge, "Welke marge geldt per productlijn, en welk doel hoort erbij?"], kandidaatActies: [] } })], []);
  check("9b tegenvoorbeeld (vorige ronde): twee vragen naar de marge zelf: één naar de overloop", dubbel.vragen.filter((q) => /marge/.test(q)).length === 1 && dubbel.overloop.some((q) => /marge/.test(q)));
  const naWaarde = F.kiesVragen([diag({ id: "D9", detector: "budget", uitkomst: "oranje", label: "x", gevolgen: { verboden: [], verplicht: [], vragen: [waarde, marge], kandidaatActies: [] } })], []);
  check("9c is de marge al als tweede vraag gesteld, dan is een losse margevraag daarna dubbel", naWaarde.vragen.includes(waarde) && naWaarde.overloop.includes(marge), naWaarde.vragen.join(" | "));
}

console.log("10. de rubriek leest van 'In het kort' alleen de kern");
{
  const md = ["## In het kort", "", "- De kosten stegen.", "", "**Wat we gaan doen**", "1. **X**: campagnes samenvoegen (nu)", "", "## Acties", "| 1 |"].join("\n");
  const s = samenvattingVan(md);
  check("10a de actie 'samenvoegen' telt niet als samenvatting", /De kosten stegen/.test(s) && !/samenvoegen/.test(s), s);
  check("10b tegenvoorbeeld: een Samenvatting-sectie telt helemaal", /samenvoegen/.test(samenvattingVan("## Samenvatting\n\n- Versnipperd: samenvoegen loont.\n\n## Acties\n")));
}

console.log("11. kleine punten");
{
  const sec = accountStandUit({
    focusMaand: "2026-11", meta, campagneMaanden: maanden,
    acties: [{ name: "Winkel.example winkelwagen", primary_for_goal: false }], actieMaanden: [{ month: "2026-11-01", conversion_action_name: "Winkel.example winkelwagen", conversions: 312.46 }],
  });
  const h = toetsActieOpStand({ campagne: "Account", ingreep: "Zet 'Winkel.example winkelwagen' op secundair" }, sec);
  const t = h.soort === "herschreven" ? h.ingreep : "";
  check("11a de maand voluit en het aantal afgerond", /november 2026/.test(t) && /\b312\b/.test(t) && !/2026-11|312,46/.test(t), t);
  check("11b geen 'alleen de aankopen' (ook een leadaccount)", !/alleen de aankopen/.test(t) && /niet meer meetelt/.test(t), t);
  check("11c de productnaam staat bij het id", R.productUitTekst("Sluit product Bank Alfa.example Sectional (shopify_us_1_2) direct uit") === "Bank Alfa.example Sectional (shopify_us_1_2)");
  check("11c tegenvoorbeeld: alleen een id blijft het id", R.productUitTekst("Sluit SKU vt-glas01 uit") === "vt-glas01");
  const rij = (campagne: string, ingreep: string): F.Actierij => ({ campagne, ingreep, waarom: "w", verwachtEffect: "e", risico: "r", wanneer: "nu", wie: "Bureau", bron: "stap 1", laag: "bijsturing", waaromNuZo: "", conflicten: [], bijSucces: "", bijMislukking: "" });
  const kv = F.klantversie({ samenvatting: ["- a"], acties: [rij("Een.example", "Eerste actie."), rij("Twee.example", `Zonder zinsgrens ${"x".repeat(400)}`), rij("Drie.example", "Derde actie.")], vragen: [] });
  // Jury maandrun 19 december 2026, punt 3: niet meer de terugvalzin "staat volledig in de actietabel", maar een eigen klantzin.
  check("11d de nummering volgt de actietabel: actie 2 valt niet weg (met een eigen klantzin), 3 blijft 3", /1\. \*\*Een\.example\*\*/.test(kv) && /2\. \*\*Twee\.example\*\*: \S/.test(kv) && !/actietabel/.test(kv) && !/…/.test(kv) && /3\. \*\*Drie\.example\*\*/.test(kv), kv);
  const kop = readFileSync("lib/analysis/maand-v3/accountstand.ts", "utf8").slice(0, 3000);
  check("11e de kop van accountstand.ts verwijst niet naar een test die niet bestaat", !/__accountstand_test\.ts/.test(kop));
}

console.log(`\nreview r11 (maand, acties en klantversie): ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
