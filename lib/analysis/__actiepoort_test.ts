// De actiepoort per biedstrategie en de strategietabel (A3 van de foutenlijst, GO2).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__actiepoort_test.ts
//
// Op de acties van de eerste echte maandanalyse (november 2026, run van 8 december), geanonimiseerd
// zoals in __fixtures__/maandrun-2026-11-gads-9990001234-stappen.json. De strategieën zijn die van het
// account: Alfa TOF handmatige CPC met 82,5% verlies door budget, Bravo BOF Doel-CPA (doel 0 in de
// sync), Delta TOF en Remarketing #2 Max. conversies, Shopping Alfa Max. klikken. Geen enkele
// campagne heeft een doel-ROAS.

import { readFileSync } from "node:fs";
import { campagneStrategieen, biedstrategieTabel, keurActie, aanpassingssoorten, strategiesoort, gewijzigdNaPeriode, type ActiepoortContext } from "./actiepoort";
import { aanbevelingenMetLot } from "./maand-aanbevelingen";
import type { ParsedStepOutput } from "./monthly-structured";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log(`  PASS  ${label}`); } else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const ALFA = "CP - Alfa Editions [TOF Exact Match] Top Locations 2025";
const BRAVO = "CP - Bravo USA [BOF] High Conv.";
const DELTA = "CP - Delta USA [TOF Exact Match] 2025";
const DELTA_BOF = "CP - Delta [BOF Exact Match] Style Names 2025";
const SHOP = "Shopping | Alfa - USA | Oct 2021";
const REM = "Remarketing #2";

const META = [
  { campaign_name: ALFA, campaign_type: "SEARCH", bidding_strategy: "MANUAL_CPC", bidding_strategy_target: 0, budget_amount: 65, serving_status: "SERVING" },
  { campaign_name: BRAVO, campaign_type: "SEARCH", bidding_strategy: "TARGET_CPA", bidding_strategy_target: 0, budget_amount: 100, serving_status: "SERVING" },
  { campaign_name: DELTA, campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 85, serving_status: "SERVING" },
  { campaign_name: DELTA_BOF, campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 33, serving_status: "SERVING" },
  { campaign_name: SHOP, campaign_type: "SHOPPING", bidding_strategy: "TARGET_SPEND", bidding_strategy_target: 0, budget_amount: 233, serving_status: "SERVING" },
  { campaign_name: REM, campaign_type: "DEMAND_GEN", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 20, serving_status: "SERVING" },
  { campaign_name: "Oud experiment", campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 20, serving_status: "ENDED" },
];
const IS = [
  { campaign_name: ALFA, month: "2026-11-01", search_budget_lost_is: 0.8251059625864432 },
  { campaign_name: DELTA, month: "2026-11-01", search_budget_lost_is: 0.708 },
  { campaign_name: BRAVO, month: "2026-11-01", search_budget_lost_is: 0.05 },
  { campaign_name: ALFA, month: "2026-10-01", search_budget_lost_is: 0.87 },
];
const strategieen = campagneStrategieen(META, IS, "2026-11");
const ctx: ActiepoortContext = { campagnes: strategieen };

console.log("\n1. Strategieën en de tabel voor stap 9, 10, 12 en 13");
{
  check("handmatige CPC herkend", strategiesoort("MANUAL_CPC") === "handmatig" && strategiesoort("TARGET_SPEND") === "max_klikken");
  check("budgetverlies van de focusmaand, niet van oktober", strategieen.find((c) => c.naam === ALFA)?.budgetverlies === 0.8251059625864432);
  check("doel 0 is onbekend, niet 0", strategieen.find((c) => c.naam === BRAVO)?.doel === null);
  const tabel = biedstrategieTabel(strategieen, "2026-11", "USD");
  check("alleen actieve campagnen", !/Oud experiment/.test(tabel));
  check("Bravo BOF: Doel-CPA met doel onbekend en apparaat als doelaanpassing", new RegExp(`\\| ${BRAVO.replace(/[.[\]]/g, "\\$&")} \\| SEARCH \\| Doel-CPA \\| onbekend \\|`).test(tabel) && /apparaat \(als aanpassing van het doel\)/.test(tabel), tabel);
  check("Delta TOF: Max. conversies, alleen -100%", tabel.split("\n").some((r) => r.includes(DELTA) && /Max\. conversies/.test(r) && /alleen -100%/.test(r)));
  check("budget heet 'vandaag' en verlies staat bij de focusmaand", /Dagbudget \(vandaag\)/.test(tabel) && /Verlies door budget \(2026-11\)/.test(tabel) && tabel.split("\n").some((r) => r.includes(ALFA) && /82,5%/.test(r)));
  check("bedragen in de valuta van het account", /US\$65\/dag/.test(tabel), tabel.split("\n").find((r) => r.includes(ALFA)));
  check("de regel over besparing bij een budgetgrens", /herverdeling binnen hetzelfde budget/.test(tabel));
  check("zonder actieve campagnes geen tabel", biedstrategieTabel([], "2026-11") === "");
}

console.log("\n2. De acties uit de run tegen de poort");
{
  // Stap 9: "Verlaag tROAS/biedingen en budget ... naar Delta" in een account zonder doel-ROAS.
  const troas = keurActie({ handeling: `Verlaag tROAS/biedingen en budget van laag-renderende US campagnes en heralloceer budget naar ${DELTA}.`, campagne: DELTA }, ctx);
  check("stap 9: 'verlaag tROAS' op Max. conversies valt weg", troas.uitkomst === "weg" && troas.regel === "doel_bestaat_niet", JSON.stringify(troas));
  const troasAccount = keurActie({ handeling: "Verlaag de tROAS op het account met 10%", campagne: null }, ctx);
  check("een doel-ROAS zonder campagne in een account zonder doel-ROAS valt weg", troasAccount.uitkomst === "weg");

  // Stap 13: "mobiel -50% bij Alfa TOF en -30% bij de overige Search-campagnes".
  const s13 = keurActie({ handeling: `Zet de mobiele biedaanpassing op -50% bij ${ALFA} en op -30% bij de overige Search-campagnes; dit is containment`, campagne: ALFA, impact: "Mobile spend-aandeel van 65,5% naar onder 50%" }, ctx);
  check("stap 13: mag op Alfa (handmatige CPC), met een voorwaarde", s13.uitkomst === "voorwaarde", JSON.stringify(s13));
  check("de voorwaarde noemt de campagnes op Max. conversies waar -30% niets doet", s13.voorwaarde?.includes(DELTA) === true && s13.voorwaarde?.includes(DELTA_BOF) === true && !s13.voorwaarde?.includes(BRAVO), s13.voorwaarde);

  // Stap 10: "-35% mobiel op Alfa TOF", "directe reductie van minimaal 1.800 mobiele spend".
  const s10 = keurActie({ handeling: `Stel een negatieve device bid adjustment van -35% in voor Mobile op campagne '${ALFA}'.`, campagne: ALFA, impact: "Directe reductie van minimaal €1.800 inefficiënte mobile spend" }, ctx);
  check("stap 10: geen besparing in een campagne die op budget begrensd is", s10.uitkomst === "voorwaarde" && /Herverdeling binnen hetzelfde budget/.test(s10.doel ?? "") && /82,5%/.test(s10.doel ?? ""), JSON.stringify(s10));

  // Stap 10: Bravo BOF op Doel-CPA: apparaat werkt als aanpassing van het doel (verworpen #28).
  const bravo = keurActie({ handeling: `Verlaag mobile bodaanpassing met -25% op '${BRAVO}' en verhoog desktop bodaanpassing met +15%.`, campagne: BRAVO }, ctx);
  check("Doel-CPA + apparaat: toegestaan als aanpassing van het doel", bravo.uitkomst === "voorwaarde" && /aanpassing van het doel per apparaat/.test(bravo.voorwaarde ?? ""), JSON.stringify(bravo));

  const delta = keurActie({ handeling: `Zet een mobiele bodaanpassing van -20% op ${DELTA}`, campagne: DELTA }, ctx);
  check("Max. conversies + apparaat -20%: weg", delta.uitkomst === "weg" && delta.regel === "bodaanpassing_smart_bidding", JSON.stringify(delta));
  check("Max. conversies + apparaat -100%: door", keurActie({ handeling: `Zet tablet op -100% bij ${DELTA}`, campagne: DELTA }, ctx).uitkomst === "door");
  check("Doel-CPA + locatiebod +20%: weg", keurActie({ handeling: `Verhoog het bod voor de locatie New York met +20% op ${BRAVO}`, campagne: BRAVO }, ctx).uitkomst === "weg");
  check("Doel-CPA + uurbod -30%: weg", keurActie({ handeling: `Verlaag het bod op zondagavond met -30% op ${BRAVO}`, campagne: BRAVO }, ctx).uitkomst === "weg");
  check("Max. conversies + doelgroepbod: weg", keurActie({ handeling: `Verhoog de doelgroepbieding voor All visitors met +30% op ${REM}`, campagne: REM }, ctx).uitkomst === "weg");
  check("CPC-bod op slim bieden: weg", keurActie({ handeling: `Verhoog het max. CPC-bod van de exacte zoekwoorden op ${DELTA}`, campagne: DELTA }, ctx).regel === "cpc_bod_op_slim_bieden");

  // Stap 12: uuraanpassingen op Shopping met Max. klikken: die past Google toe.
  const shop = keurActie({ handeling: `Stel een negatieve bodaanpassing in van -40% voor weekdagen tussen 21:00 en 23:00 uur op ${SHOP}`, campagne: SHOP }, ctx);
  check("Max. klikken + uurbod: door (de poort kijkt naar de strategie, de segmentdrempel naar het volume)", shop.uitkomst === "door", JSON.stringify(shop));
  check("pauzeren is geen bodaanpassing", keurActie({ handeling: `Pauzeer campagne '${REM}'`, campagne: REM }, ctx).uitkomst === "door");
  check("een doel-CPA op een campagne met Doel-CPA mag", keurActie({ handeling: `Verlaag de doel-CPA van ${BRAVO} met 10%`, campagne: BRAVO }, ctx).uitkomst === "door");
  // Een doel INSTELLEN op Max. conversies is een strategiewissel, geen wijziging van een bestaand doel:
  // de voorwaarde "Alleen als ... een doel-CPA heeft ingesteld" was daar onzin.
  const instellen = keurActie({ handeling: `Stel een doel-CPA van $250 in op ${DELTA}`, campagne: DELTA }, ctx);
  check("een doel-CPA instellen op Max. conversies: mag, met de leerperiode als voorwaarde", instellen.uitkomst === "voorwaarde" && instellen.regel === "strategiewissel_leerperiode" && !/Alleen als/.test(instellen.voorwaarde ?? ""), JSON.stringify(instellen));
  check("een bestaand doel-CPA wijzigen op Max. conversies: alleen als hij is ingesteld", /Alleen als .* een doel-CPA heeft ingesteld/.test(keurActie({ handeling: `Verlaag de doel-CPA van ${DELTA} met 10%`, campagne: DELTA }, ctx).voorwaarde ?? ""));
  check("soorten: apparaat + schema", JSON.stringify(aanpassingssoorten("mobiel -20% en zondag +10%")) === JSON.stringify(["apparaat", "schema"]));
}

console.log("\n2a. Budgetacties zijn geen bodaanpassing (review fase A)");
{
  // Delta TOF (Max. conversies) verloor 70,8% van de vertoningen door budget: een budgetverhoging is daar
  // de logische actie. De poort van fase A gooide die weg als "locatieaanpassing" ('staat'), "schema"
  // ('s avonds) of "apparaat" (desktop en mobiel in de context).
  const zinnen = [
    `Verhoog het dagbudget van ${DELTA} met +20%, nu de campagne op budget begrensd staat`,
    `Verhoog het dagbudget van ${DELTA} met +30% zodat de campagne ook 's avonds blijft vertonen`,
    `Verhoog het dagbudget van ${DELTA} met +20%; de campagne verliest vertoningen op desktop en mobiel`,
  ];
  for (const zin of zinnen) {
    const u = keurActie({ handeling: zin, campagne: DELTA }, ctx);
    check(`budgetactie door: "${zin.slice(zin.indexOf("met"), zin.indexOf("met") + 45)}..."`, u.uitkomst === "door" && aanpassingssoorten(zin).length === 0, JSON.stringify(u));
  }
  check("'geoptimaliseerde' is geen locatie", aanpassingssoorten("Verlaag het bod -20% op de geoptimaliseerde zoekwoorden").every((x) => x !== "locatie"));
  check("een bodaanpassing met budget in de zin blijft een bodaanpassing", aanpassingssoorten("Verlaag de mobiele bodaanpassing met -30%, het budget blijft gelijk").includes("apparaat"));
  check("een geografische bodaanpassing wordt herkend", aanpassingssoorten("Verhoog het bod op geografische regio Texas met +15%").includes("locatie"));
}

console.log("\n2c. Overschakelen naar een doelstrategie is geen 'doel bestaat niet' (review fase A, #39/#91)");
{
  const shopRoas = keurActie({ handeling: `Schakel ${SHOP} over van Max. klikken naar Max. conversiewaarde met een doel-ROAS van 300%`, campagne: SHOP }, ctx);
  check("Max. klikken -> doel-ROAS: door, met leerperiode", shopRoas.uitkomst === "voorwaarde" && shopRoas.regel === "strategiewissel_leerperiode", JSON.stringify(shopRoas));
  const alfaCpa = keurActie({ handeling: `Zet ${ALFA} van handmatige CPC over naar Doel-CPA`, campagne: ALFA }, ctx);
  check("handmatige CPC -> Doel-CPA: door, met leerperiode", alfaCpa.uitkomst === "voorwaarde" && /leerperiode/.test(alfaCpa.voorwaarde ?? ""), JSON.stringify(alfaCpa));
  check("een niet-bestaand doel WIJZIGEN blijft weg", keurActie({ handeling: `Verlaag de doel-ROAS van ${SHOP} naar 250%`, campagne: SHOP }, ctx).uitkomst === "weg");
}
{
}

console.log("\n2b. Al gewijzigd na de analysemaand: evalueer eerst, alleen bij een W-feit (GO1, bevinding #20)");
{
  // Op 1 december ging het budget van Alfa TOF van 425 naar 65; de analyse van november adviseerde
  // daarna budget- en biedwijzigingen op diezelfde campagne alsof er niets gebeurd was.
  const kaart = gewijzigdNaPeriode([
    { change_datetime: "2026-12-01T07:42:52Z", campaign_name: ALFA, resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", old_value: '{"campaignBudget":{"amountMicros":"425000000"}}', new_value: '{"campaignBudget":{"amountMicros":"65000000"}}' },
    { change_datetime: "2026-11-20T10:00:00Z", campaign_name: BRAVO, resource_type: "CAMPAIGN", change_type: "UPDATE", old_value: '{"campaign":{"status":"PAUSED"}}', new_value: '{"campaign":{"status":"ENABLED"}}' },
    { change_datetime: "2026-12-03T10:00:00Z", campaign_name: ALFA, resource_type: "AD_GROUP", change_type: "CREATE", old_value: "", new_value: "" },
    // Alleen een nieuwe uitsluiting en een advertentie: geen W-feit.
    { change_datetime: "2026-12-04T10:00:00Z", campaign_name: DELTA, resource_type: "CAMPAIGN_CRITERION", change_type: "CREATE", old_value: "", new_value: "" },
    { change_datetime: "2026-12-04T10:00:00Z", campaign_name: DELTA, resource_type: "AD_GROUP_AD", change_type: "CREATE", old_value: "", new_value: "" },
    // Budget +10%: onder de 20%, geen W-feit.
    { change_datetime: "2026-12-05T10:00:00Z", campaign_name: SHOP, resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", old_value: '{"campaignBudget":{"amountMicros":"30000000"}}', new_value: '{"campaignBudget":{"amountMicros":"33000000"}}' },
  ], "2026-11-30");
  check("alleen wijzigingen na de analysemaand, laatste datum", kaart.get(ALFA.toLowerCase())?.datum === "2026-12-03" && !kaart.has(BRAVO.toLowerCase()));
  // Jury maandrun 12 december 2026, verbeterpunt 8: een soort van een andere dag dan de laatste draagt haar eigen datum.
  check("de soorten in gewone taal, elk met haar eigen datum", JSON.stringify(kaart.get(ALFA.toLowerCase())?.soorten) === JSON.stringify(["budget van 425 naar 65 op 2026-12-01", "nieuwe advertentiegroep"]), JSON.stringify(kaart.get(ALFA.toLowerCase())));
  check("een campagne met alleen een nieuwe uitsluiting of advertentie: geen W-feit", !kaart.has(DELTA.toLowerCase()));
  check("een budgetwijziging van 10%: geen W-feit", !kaart.has(SHOP.toLowerCase()));
  const uit = keurActie({ handeling: `Verhoog het dagbudget van ${ALFA} met 20%`, campagne: ALFA }, { ...ctx, gewijzigdNaPeriode: kaart });
  check("een actie op een campagne met een W-feit erna: evalueer eerst, met de soort", uit.uitkomst === "voorwaarde" && uit.regel === "evalueer_niet_opnieuw_adviseren" && /al gewijzigd \(budget van 425 naar 65 op 2026-12-01, nieuwe advertentiegroep; laatst op 2026-12-03\)/.test(uit.voorwaarde ?? ""), JSON.stringify(uit));
  check("een campagne met alleen een nieuwe uitsluiting erna: geen 'evalueer eerst'", keurActie({ handeling: `Verhoog het dagbudget van ${DELTA} met 20%`, campagne: DELTA }, { ...ctx, gewijzigdNaPeriode: kaart }).uitkomst === "door");
  check("zonder wijziging erna: door", keurActie({ handeling: `Verhoog het dagbudget van ${ALFA} met 20%`, campagne: ALFA }, ctx).uitkomst === "door");
  const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
  check("de route leest soort en waarden van de wijzigingen, op de W-feit-resources", /select\("change_datetime, campaign_name, resource_type, change_type, old_value, new_value, user_email"\)\s*\.eq\("client_id", clientId\)\s*\.in\("resource_type", \[\.\.\.W_FEIT_RESOURCES\]\)/.test(route));
}

console.log("\n3. In de eindlaag: de run van 8 december met de poort");
{
  const stappen = JSON.parse(readFileSync(new URL("./__fixtures__/maandrun-2026-11-gads-9990001234-stappen.json", import.meta.url).pathname, "utf8")) as ParsedStepOutput[];
  const opties = { stappenZonderData: [6], campagnes: META.map((m) => m.campaign_name), maxAanbevelingen: 4 };
  const zonder = aanbevelingenMetLot(stappen, opties);
  const met = aanbevelingenMetLot(stappen, { ...opties, keurActie: (a) => keurActie(a, ctx) });
  check("(zonder poort komt de actie van stap 13 erdoor zonder voorwaarde)", zonder.aanbevelingen.some((a) => /mobiele biedaanpassing op -50%/.test(a.handeling) && !/Max\. conversies/.test(a.voorwaarde)));
  const mobiel = met.aanbevelingen.find((a) => /mobiele biedaanpassing op -50%/.test(a.handeling));
  check("met poort: de mobiele actie draagt de voorwaarde over de campagnes op Max. conversies", !!mobiel && mobiel.voorwaarde.includes(DELTA), mobiel?.voorwaarde);
  check("geen enkele aanbeveling noemt een doel-ROAS", !met.aanbevelingen.some((a) => /troas|doel-roas/i.test(a.handeling)));
  const troasLot = met.loten.find((l) => /tROAS/.test(l.actie));
  check("de tROAS-actie staat met reden in de loten", !!troasLot && /geweigerd door de actiepoort \(doel_bestaat_niet\)/.test(troasLot.lot), JSON.stringify(troasLot));
  check("elke actie van een stap met data heeft een lot", stappen.filter((s) => s.stepNumber !== 6 && s.stepNumber !== 13).every((s) => s.actions.every((_, i) => met.loten.some((l) => l.id === `A${s.stepNumber}.${i + 1}`))));
  check("de besparing van stap 10 komt niet als geldbedrag terug", !met.aanbevelingen.some((a) => /1\.800/.test(a.doel)));
}

console.log("\n4. Bedrading in de maandroute");
{
  const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8");
  check("stap 9, 10 en 12 krijgen de strategietabel", /\$\{geoSection\}\$\{accountYoySection\}\$\{strategieTabel\}`/.test(route) && /apparaatDrempelSectie\([^\n]*\)\}\$\{strategieTabel\}`/.test(route) && /buildStep12AvailabilityInstruction\([^\n]*\)\}\$\{strategieTabel\}`/.test(route));
  // Stap 7 gaf in de run budget- en pacingadvies ("Evalueer ad schedule en pacing", #5, #17, #52).
  check("stap 7B (de acties van stap 7) krijgt de strategietabel", /## Search Term actie-set\n\$\{actionTermsTabel\}\$\{strategieTabel\}/.test(route));
  check("stap 13 krijgt de strategietabel", /\$\{stapactieBlok[^\n]*\$\{strategieTabel\}/.test(route));
  check("de eindlaag krijgt de actiepoort, met de wijzigingen na de analysemaand en de afspraken met de klant", /keurActie: \(actie\) => keurActie\(actie, \{ campagnes: strategieen, gewijzigdNaPeriode: campagnesGewijzigdNa, afspraken: afsprakenVoorPoort, metingRood: metingRoodVoorPoort, eigenWijzigingen: eigenRecent \}\)/.test(route));
  check("de metadata van stap 1 noemt het budget 'vandaag' en een doel van 0 'onbekend'", /stand van vandaag, niet van de analysemaand/.test(route) && /bidding_strategy_target\) > 0 \? cm\.bidding_strategy_target : [^\n]*"onbekend"/.test(route));
}

console.log("\n5. Maximaliseren per bidding_target_bron (review sync-pakket 1, punt 6)");
{
  const M = (naam: string, bron: string | null, doel: number) => ({ campaign_name: naam, campaign_type: "SEARCH", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: doel, budget_amount: 50, serving_status: "SERVING", ...(bron == null ? {} : { bidding_target_bron: bron }) });
  const st = campagneStrategieen([M("Met doel", "campagne", 40), M("Portfolio", "portfolio", 35), M("Geen doel", "geen", 0), M("Onbekend", "portfolio_onbekend", 0), M("Oud", null, 0)], [], "2026-11");
  const k = (campagne: string, handeling: string) => keurActie({ handeling, campagne }, { campagnes: st });
  const met = k("Met doel", "Verhoog de doel-CPA van Met doel naar 45");
  check("met een gelezen doel (campagne): geen voorwaarde over het doel", met.uitkomst !== "weg" && !/het doel staat niet in de data/.test(met.voorwaarde ?? ""), JSON.stringify(met));
  const port = k("Portfolio", "Verhoog de doel-CPA van Portfolio naar 40");
  check("met een gelezen doel (portfolio): geen voorwaarde over het doel", port.uitkomst !== "weg" && !/het doel staat niet in de data/.test(port.voorwaarde ?? ""), JSON.stringify(port));
  const geen = k("Geen doel", "Verlaag de doel-CPA van Geen doel naar 30");
  check("bron 'geen': het doel bestaat niet, weggestreept", geen.uitkomst === "weg" && geen.regel === "doel_bestaat_niet", JSON.stringify(geen));
  const onb = k("Onbekend", "Verlaag de doel-CPA van Onbekend naar 30");
  check("portfolio_onbekend: een voorwaarde", onb.uitkomst === "voorwaarde" && /het doel staat niet in de data/.test(onb.voorwaarde ?? ""), JSON.stringify(onb));
  const oud = k("Oud", "Verlaag de doel-CPA van Oud naar 30");
  check("zonder bron (rij van vóór 134): een voorwaarde", oud.uitkomst === "voorwaarde" && /het doel staat niet in de data/.test(oud.voorwaarde ?? ""), JSON.stringify(oud));
  const accountGeen = keurActie({ handeling: "Verlaag de doel-CPA op het account met 10%", campagne: null }, { campagnes: campagneStrategieen([M("Geen doel", "geen", 0)], [], "2026-11") });
  check("account met alleen Maximaliseren zonder doel (bron geen): weggestreept", accountGeen.uitkomst === "weg" && accountGeen.regel === "doel_bestaat_niet", JSON.stringify(accountGeen));
  const app = k("Met doel", "Verlaag de mobiele bodaanpassing met -25% op Met doel");
  check("Maximaliseren met doel + apparaat: als aanpassing van het doel, zoals Doel-CPA", app.uitkomst === "voorwaarde" && /aanpassing van het doel per apparaat/.test(app.voorwaarde ?? ""), JSON.stringify(app));
  const appGeen = k("Geen doel", "Verlaag de mobiele bodaanpassing met -25% op Geen doel");
  check("Maximaliseren zonder doel + apparaat: weg (alleen -100%)", appGeen.uitkomst === "weg" && appGeen.regel === "bodaanpassing_smart_bidding", JSON.stringify(appGeen));
  const tabel = biedstrategieTabel(st, "2026-11", "EUR");
  check("de tabel: Maximaliseren met doel werkt als Doel-CPA", tabel.split("\n").some((r) => r.includes("| Met doel |") && /apparaat \(als aanpassing van het doel\)/.test(r)) && tabel.split("\n").some((r) => r.includes("| Geen doel |") && /alleen -100%/.test(r)), tabel);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
