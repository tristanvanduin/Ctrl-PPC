// Test: de kansenlaag van de maandanalyse (ronde 3, onderzoek stap 3; jury maandrun 11 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__kansen_test.ts
//
// De analyse noemde geen enkele kans: een rode telling zette elke campagne op "geen kans" (diagnoseBudget), en de rest
// stond hoogstens als losse waarneming ("551 met een fout in de feed"). Een kans in dollars was op 32 verkopen
// schijnprecisie. Hier: een rangorde met een vraag, geen bedragen onder 30 verkopen, lage zekerheid bij een rode meting
// in plaats van weg, en nooit tegen een wijziging van de laatste 14 dagen in. Op de oude code faalt elk blok (geen
// kansen.ts; een rode telling gaf geen kans). Namen verzonnen, aantallen in de vorm van de klant van de jury.

import { bouwKansen, kansenSectie, rendementOpVerkopen, type KansenInvoer } from "./kansen";
import { bouwFeitenblad } from "./feitenblad";
import { diagnoseBudget, stelDiagnoses } from "./diagnose";
import { renderKlantFormat } from "./format";
import { BETA, diagnoseContext as ctx, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const TOF = "Search Alfa";
const BETA_C = "Search Beta";
const SHOP = "Shopping Gamma";
const BOF = "Search Gamma Merk";
const maanden = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const campagnes = maanden.flatMap((m) => [
  { month: `${m}-01`, campaign_name: TOF, campaign_type: "SEARCH", cost: 2000 },
  { month: `${m}-01`, campaign_name: BETA_C, campaign_type: "SEARCH", cost: 6000 },
  { month: `${m}-01`, campaign_name: SHOP, campaign_type: "SHOPPING", cost: 6000 },
  { month: `${m}-01`, campaign_name: BOF, campaign_type: "SEARCH", cost: 3000 },
]);
// Verkopen (waarde per conversie boven 500) juni t/m oktober, in november niets (de import ontbreekt); leads ernaast.
const verkoop = (m: string, campagne: string, c: number, w: number) => ({ month: `${m}-01`, campaign_name: campagne, conversion_action_name: "Telefoonverkoop", conversions: c, conversions_value: w });
const actieMaanden = [
  verkoop("2026-07", TOF, 2, 14000), verkoop("2026-09", TOF, 3, 16000),
  verkoop("2026-08", BETA_C, 5, 56000),
  verkoop("2026-07", SHOP, 4, 22000), verkoop("2026-10", SHOP, 3, 21000),
  verkoop("2026-10", BOF, 2, 6000),
  ...maanden.map((m) => ({ month: `${m}-01`, campaign_name: BETA_C, conversion_action_name: "Chatlead", conversions: 40, conversions_value: 800 })),
];
const basis = (over: Partial<KansenInvoer> = {}): KansenInvoer => ({
  focusMaand: "2026-11", valuta: "USD", campagnes, actieMaanden,
  impressieAandeel: [{ month: "2026-11-01", campaign_name: TOF, search_budget_lost_is: 0.71 }, { month: "2026-11-01", campaign_name: BOF, search_budget_lost_is: 0.4 }],
  campagneMeta: [{ campaign_name: TOF, campaign_type: "SEARCH" }, { campaign_name: BETA_C, campaign_type: "SEARCH" }, { campaign_name: SHOP, campaign_type: "SHOPPING" }, { campaign_name: BOF, campaign_type: "SEARCH" }],
  catalogus: [
    ...Array.from({ length: 48 }, (_, i) => ({ item_id: `g${i}`, brand: "merk gamma", issues: "not_eligible_in_any_campaign" })),
    ...Array.from({ length: 35 }, (_, i) => ({ item_id: `d${i}`, brand: "merk delta", issues: "landing_page_error,not_eligible_in_any_campaign" })),
    ...Array.from({ length: 20 }, (_, i) => ({ item_id: `o${i}`, brand: "merk omega", issues: i < 5 ? "not_eligible_in_any_campaign" : null })),
  ],
  campagnesMetDoelgroep: new Set<string>(),
  metingRood: false, vandaag: "2026-12-11",
  ...over,
});

// ── Rendement op verkopen ───────────────────────────────────────────────────
const r = rendementOpVerkopen(basis());
check("het venster eindigt op de laatste maand met verkopen (oktober), niet op het gat van november", r.venster?.tot === "2026-10" && r.venster?.van === "2026-05", JSON.stringify(r.venster));
check("leads (waarde per conversie onder 500) tellen niet als verkoop", r.totaalVerkopen === 19, String(r.totaalVerkopen));
check("de rangorde over juni t/m oktober: Alfa (30.000 op 10.000), Beta, Shopping, BOF", r.rijen.filter((x) => x.verkopen > 0).map((x) => x.campagne).join(" > ") === [TOF, BETA_C, SHOP, BOF].join(" > "), r.rijen.map((x) => `${x.campagne} ${x.roas}`).join(" | "));

// ── De kansen ───────────────────────────────────────────────────────────────
const k = bouwKansen(basis());
const rend = k.filter((x) => x.soort === "rendement_verkopen");
check("rendement: de bovenste drie, met het aantal verkopen erbij", rend.length === 3 && rend.every((x) => /\d verkop/.test(x.onderbouwing)) && /Plaats 1 van 4 campagnes met minstens 2 verkopen/.test(rend[0].onderbouwing), rend.map((x) => x.onderbouwing).join(" || "));
check("onder 30 verkopen geen omzetbedrag (geen US$)", k.every((x) => !/US\$|\$\s?\d/.test(x.onderbouwing)), k.map((x) => x.onderbouwing).join(" || "));
check("elke kans eindigt op een vraag", k.every((x) => x.vraag.trim().endsWith("?")));
const budget = k.find((x) => x.soort === "budgetverlies");
check("verlies door budget: alleen bij een campagne in de bovenste helft (Alfa, niet BOF)", !!budget && budget.object === TOF && !k.some((x) => x.soort === "budgetverlies" && x.object === BOF), JSON.stringify(k.map((x) => [x.soort, x.object])));
const merken = k.find((x) => x.soort === "merk_zonder_campagne");
check("merken zonder campagne: alleen merken waarvan geen product in een campagne staat", !!merken && /merk gamma \(48\)/.test(merken.onderbouwing) && /merk delta \(35\)/.test(merken.onderbouwing) && !/omega/.test(merken.onderbouwing) && /geen fout in de feed/.test(merken.onderbouwing), merken?.onderbouwing);
const doelgroep = k.find((x) => x.soort === "search_zonder_doelgroep");
check("Search zonder doelgroep: de Search-campagnes met kosten, niet Shopping", !!doelgroep && !doelgroep.object.includes(SHOP) && doelgroep.object.includes(BETA_C), doelgroep?.object);
check("Search zonder doelgroep: onbekend (null) geeft geen kans", !bouwKansen(basis({ campagnesMetDoelgroep: null })).some((x) => x.soort === "search_zonder_doelgroep"));
check("een campagne met een doelgroep valt weg", !bouwKansen(basis({ campagnesMetDoelgroep: new Set([BETA_C, TOF, BOF]) })).some((x) => x.soort === "search_zonder_doelgroep"));

// Boven 30 verkopen mag het bedrag erbij.
const veel = bouwKansen(basis({ actieMaanden: [...actieMaanden, verkoop("2026-10", BETA_C, 30, 300000)] }));
check("vanaf 30 verkopen staat de verkoopwaarde erbij, eronder niet", /verkoopwaarde US\$/.test(veel.find((x) => x.object === BETA_C && x.soort === "rendement_verkopen")?.onderbouwing ?? "") && !/verkoopwaarde/.test(veel.find((x) => x.object === TOF && x.soort === "rendement_verkopen")?.onderbouwing ?? "x"), veel.map((x) => x.onderbouwing).join(" || "));

// ── Rode meting: lagere zekerheid, de kans blijft ───────────────────────────
const rood = bouwKansen(basis({ metingRood: true }));
check("bij een rode meting blijven de kansen staan", rood.length === k.length);
check("met lage zekerheid en 'na de meetfix'", rood.filter((x) => x.soort === "rendement_verkopen" || x.soort === "budgetverlies").every((x) => x.zekerheid === "laag") && /na de meetfix/i.test(rood.find((x) => x.soort === "budgetverlies")?.onderbouwing ?? ""));

// ── Een recente wijziging gaat voor ─────────────────────────────────────────
const gewijzigd = bouwKansen(basis({ wijzigingen: new Map([[TOF.toLowerCase(), { datum: "2026-12-01", soorten: ["budget van 425 naar 65"] }]]) }));
const tofKans = gewijzigd.find((x) => x.soort === "budgetverlies");
check("een kans op een campagne die op 1 december gewijzigd is: aangehouden tot 15 december", tofKans?.aangehouden?.vanaf === "2026-12-15" && /draait die wijziging niet terug/.test(tofKans.aangehouden.reden), JSON.stringify(tofKans?.aangehouden));
check("een aangehouden budgetkans vraagt niet meer om extra budget, maar naar de wijziging", !!tofKans && !/meer budget/.test(tofKans.vraag) && /bedoeld als blijvend/.test(tofKans.vraag), tofKans?.vraag);
const oud = bouwKansen(basis({ wijzigingen: new Map([[TOF.toLowerCase(), { datum: "2026-11-10", soorten: ["statuswijziging"] }]]) }));
check("een wijziging van meer dan 14 dagen geleden houdt niets aan", !oud.some((x) => x.aangehouden));

check("een campagne met één verkoop staat niet in de rangorde", !bouwKansen(basis({ actieMaanden: [...actieMaanden, verkoop("2026-10", "Remarketing Een", 1, 12000)], campagnes: [...campagnes, { month: "2026-10-01", campaign_name: "Remarketing Een", campaign_type: "DISPLAY", cost: 500 }] })).some((x) => x.object === "Remarketing Een"));
check("een recente wijziging houdt geen vraag of observatie aan, alleen de budgetkans", !gewijzigd.some((x) => x.soort !== "budgetverlies" && x.aangehouden));

// ── De sectie ───────────────────────────────────────────────────────────────
const sectie = kansenSectie(gewijzigd);
check("de sectie: genummerd, met de vraag, zonder interne codes", /^## Kansen/.test(sectie) && /\n1\. \*\*/.test(sectie) && /Vraag: /.test(sectie) && !/\b[A-Z]-\d{2}\b|\bK\d\b|_/.test(sectie), sectie);
check("de sectie zegt 'aangehouden tot'", /Aangehouden tot 2026-12-15/.test(sectie));
check("geen kansen: geen sectie", kansenSectie([]) === "");

// ── Het klantdocument krijgt de sectie ──────────────────────────────────────
{
  const blad = bouwFeitenblad(lfDiagnoseInvoer());
  const doc = renderKlantFormat({ cijferregels: [], diagnoses: [], acties: { rijen: [], lot: [], geweigerd: [], vragen: [] } as never, onbesprokenVerliesposten: [], blad, kansen: sectie });
  check("het klantdocument heeft de kansen, na de acties", doc.includes("## Kansen") && doc.indexOf("## Kansen") < doc.indexOf("## Diagnoses") || (doc.includes("## Kansen") && !doc.includes("## Diagnoses")), doc.slice(0, 400));
}

// ── diagnoseBudget: een rode telling blokkeert de kans niet meer ────────────
{
  const basisInvoer = lfDiagnoseInvoer({ doelen: { cpa: 200 } });
  const invoer = { ...basisInvoer, impressieAandeel: [...(basisInvoer.impressieAandeel ?? []), { campaign_name: BETA, month: "2026-09-01", search_impression_share: 0.12, search_budget_lost_is: 0.85, search_rank_lost_is: 0.03 }] };
  const blad = bouwFeitenblad(invoer);
  const groen = diagnoseBudget(blad, { lichten: { telling: "groen", waarde: "groen", waardeTelt: true, actiesBekend: true }, leads: false, wanneer: "na de piek" });
  const roodB = diagnoseBudget(blad, { lichten: { telling: "rood", waarde: "rood", waardeTelt: true, actiesBekend: true }, leads: false, wanneer: "na de piek" });
  const kansGroen = groen.find((d) => d.uitkomst === "oranje" && d.campagnes?.includes(BETA));
  const kansRood = roodB.find((d) => d.uitkomst === "oranje" && d.campagnes?.includes(BETA));
  check("(groen: Beta is een kans, zoals in __budgetlat_test)", !!kansGroen && kansGroen.zekerheid === "middel");
  check("rood: Beta blijft een kans, met lage zekerheid", !!kansRood && kansRood.zekerheid === "laag", roodB.map((d) => `${d.uitkomst} ${d.label} ${d.zekerheid}`).join(" | "));
  check("rood: het opschalen wacht op de meetfix", /meetfix/i.test(kansRood?.gevolgen.kandidaatActies[0]?.wanneer ?? ""), kansRood?.gevolgen.kandidaatActies[0]?.wanneer);
  // In de keten (stelDiagnoses) met een gezonde meting: ongewijzigd.
  check("(de keten met een gezonde meting: ongewijzigd)", stelDiagnoses(blad, ctx({ doelenIngesteld: true })).diagnoses.some((d) => d.detector === "budget" && d.uitkomst === "oranje"));
}

console.log(`kansen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
