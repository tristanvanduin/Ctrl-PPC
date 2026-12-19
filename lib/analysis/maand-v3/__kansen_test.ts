// Test: de kansenlaag van de maandanalyse (ronde 3, onderzoek stap 3; jury maandrun 11 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__kansen_test.ts
//
// De analyse noemde geen enkele kans: een rode telling zette elke campagne op "geen kans" (diagnoseBudget), en de rest
// stond hoogstens als losse waarneming ("551 met een fout in de feed"). Een kans in dollars was op 32 verkopen
// schijnprecisie. Hier: een rangorde met een vraag, geen bedragen onder 30 verkopen, lage zekerheid bij een rode meting
// in plaats van weg, en nooit tegen een wijziging van de laatste 14 dagen in. Op de oude code faalt elk blok (geen
// kansen.ts; een rode telling gaf geen kans). Namen verzonnen en neutraal (review ronde 3, K7: geen merken of
// campagnestructuur van een klant), aantallen in de vorm van de klant van de jury.

import { bouwKansen, kansenSectie, rendementOpVerkopen, verkoopTeller, waardeUitVerkopen, type KansenInvoer } from "./kansen";
import { campagnesMetDoelgroepUit } from "./bronnen-laden";
import { bouwFeitenblad } from "./feitenblad";
import { diagnoseBudget, stelDiagnoses } from "./diagnose";
import { renderKlantFormat } from "./format";
import { BETA, diagnoseContext as ctx, lfDiagnoseInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const ALFA = "Search Alfa";
const BETA_C = "Search Beta";
const SHOP = "Shopping Gamma";
const GAMMA_MERK = "Search Gamma Merk";
const maanden = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
const campagnes = maanden.flatMap((m) => [
  { month: `${m}-01`, campaign_name: ALFA, campaign_type: "SEARCH", cost: 2000 },
  { month: `${m}-01`, campaign_name: BETA_C, campaign_type: "SEARCH", cost: 6000 },
  { month: `${m}-01`, campaign_name: SHOP, campaign_type: "SHOPPING", cost: 6000 },
  { month: `${m}-01`, campaign_name: GAMMA_MERK, campaign_type: "SEARCH", cost: 3000 },
]);
// Verkopen (waarde per conversie boven 500) juni t/m oktober, in november niets (de import ontbreekt); leads ernaast.
const verkoop = (m: string, campagne: string, c: number, w: number) => ({ month: `${m}-01`, campaign_name: campagne, conversion_action_name: "Telefoonverkoop", conversions: c, conversions_value: w });
const actieMaanden = [
  verkoop("2026-07", ALFA, 2, 14000), verkoop("2026-09", ALFA, 3, 16000),
  verkoop("2026-08", BETA_C, 5, 56000),
  verkoop("2026-07", SHOP, 4, 22000), verkoop("2026-10", SHOP, 3, 21000),
  verkoop("2026-10", GAMMA_MERK, 2, 6000),
  ...maanden.map((m) => ({ month: `${m}-01`, campaign_name: BETA_C, conversion_action_name: "Chatlead", conversions: 40, conversions_value: 800 })),
];
const basis = (over: Partial<KansenInvoer> = {}): KansenInvoer => ({
  focusMaand: "2026-11", valuta: "USD", campagnes, actieMaanden,
  impressieAandeel: [{ month: "2026-11-01", campaign_name: ALFA, search_budget_lost_is: 0.71 }, { month: "2026-11-01", campaign_name: GAMMA_MERK, search_budget_lost_is: 0.4 }],
  campagneMeta: [{ campaign_name: ALFA, campaign_type: "SEARCH" }, { campaign_name: BETA_C, campaign_type: "SEARCH" }, { campaign_name: SHOP, campaign_type: "SHOPPING" }, { campaign_name: GAMMA_MERK, campaign_type: "SEARCH" }],
  catalogus: [
    ...Array.from({ length: 48 }, (_, i) => ({ item_id: `g${i}`, brand: "merk gamma", issues: "not_eligible_in_any_campaign" })),
    ...Array.from({ length: 35 }, (_, i) => ({ item_id: `d${i}`, brand: "merk delta", issues: "landing_page_error,not_eligible_in_any_campaign" })),
    ...Array.from({ length: 20 }, (_, i) => ({ item_id: `o${i}`, brand: "merk omega", issues: i < 5 ? "not_eligible_in_any_campaign" : null })),
  ],
  // Het account heeft wel doelgroeprijen (bij een andere campagne): anders is "geen doelgroep" niet gemeten.
  campagnesMetDoelgroep: new Set<string>(["Display Delta"]),
  metingRood: false, vandaag: "2026-12-11",
  ...over,
});

// ── Rendement op verkopen ───────────────────────────────────────────────────
const r = rendementOpVerkopen(basis());
// Jury 17 december, fout a: de verkopen beginnen in juli; het venster begint daar (niet bij mei, het vaste blok van zes).
check("het venster eindigt op de laatste maand met verkopen (oktober), niet op het gat van november, en begint bij de eerste verkoopmaand (juli)", r.venster?.tot === "2026-10" && r.venster?.van === "2026-07" && r.ingekort, JSON.stringify(r.venster));
check("leads (waarde per conversie onder 500) tellen niet als verkoop", r.totaalVerkopen === 19, String(r.totaalVerkopen));
check("de rangorde over juni t/m oktober: Alfa (30.000 op 10.000), Beta, Shopping, GAMMA_MERK", r.rijen.filter((x) => x.verkopen > 0).map((x) => x.campagne).join(" > ") === [ALFA, BETA_C, SHOP, GAMMA_MERK].join(" > "), r.rijen.map((x) => `${x.campagne} ${x.roas}`).join(" | "));

// ── De kansen ───────────────────────────────────────────────────────────────
const k = bouwKansen(basis());
const rend = k.filter((x) => x.soort === "rendement_verkopen");
check("rendement: de bovenste drie, met het aantal verkopen erbij", rend.length === 3 && rend.every((x) => /\d verkop/.test(x.onderbouwing)) && /Plaats 1 van 4 campagnes met minstens 2 verkopen/.test(rend[0].onderbouwing), rend.map((x) => x.onderbouwing).join(" || "));
// Per campagne geen omzetbedrag onder de 30 verkopen; de winstgevendheid van het HELE account noemt de bedragen wel (jury
// maandrun 12 december 2026, verbeterpunt 5: kosten per verkoop en ROAS op gemeten verkopen, tegen break-even).
check("onder 30 verkopen geen omzetbedrag per campagne (geen US$)", k.filter((x) => x.soort !== "winstgevendheid").every((x) => !/US\$|\$\s?\d/.test(x.onderbouwing)), k.map((x) => x.onderbouwing).join(" || "));
check("elke kans eindigt op een vraag", k.every((x) => x.vraag.trim().endsWith("?")));
const budget = k.find((x) => x.soort === "budgetverlies");
check("verlies door budget: alleen bij een campagne in de bovenste helft (Alfa, niet GAMMA_MERK)", !!budget && budget.object === ALFA && !k.some((x) => x.soort === "budgetverlies" && x.object === GAMMA_MERK), JSON.stringify(k.map((x) => [x.soort, x.object])));
const merken = k.find((x) => x.soort === "merk_zonder_campagne");
check("merken zonder campagne: alleen merken waarvan geen product in een campagne staat", !!merken && /merk gamma \(48\)/.test(merken.onderbouwing) && /merk delta \(35\)/.test(merken.onderbouwing) && !/omega/.test(merken.onderbouwing) && /geen fout in de feed/.test(merken.onderbouwing), merken?.onderbouwing);
const doelgroep = k.find((x) => x.soort === "search_zonder_doelgroep");
check("Search zonder doelgroep: de Search-campagnes met kosten, niet Shopping", !!doelgroep && !doelgroep.object.includes(SHOP) && doelgroep.object.includes(BETA_C), doelgroep?.object);
check("Search zonder doelgroep: onbekend (null) geeft geen kans", !bouwKansen(basis({ campagnesMetDoelgroep: null })).some((x) => x.soort === "search_zonder_doelgroep"));
check("een campagne met een doelgroep valt weg", !bouwKansen(basis({ campagnesMetDoelgroep: new Set([BETA_C, ALFA, GAMMA_MERK]) })).some((x) => x.soort === "search_zonder_doelgroep"));

// Boven 30 verkopen mag het bedrag erbij.
const veel = bouwKansen(basis({ actieMaanden: [...actieMaanden, verkoop("2026-10", BETA_C, 30, 300000)] }));
check("vanaf 30 verkopen staat de verkoopwaarde erbij, eronder niet", /verkoopwaarde US\$/.test(veel.find((x) => x.object === BETA_C && x.soort === "rendement_verkopen")?.onderbouwing ?? "") && !/verkoopwaarde/.test(veel.find((x) => x.object === ALFA && x.soort === "rendement_verkopen")?.onderbouwing ?? "x"), veel.map((x) => x.onderbouwing).join(" || "));

// ── Rode meting: lagere zekerheid, de kans blijft ───────────────────────────
const rood = bouwKansen(basis({ metingRood: true }));
check("bij een rode meting blijven de kansen staan", rood.length === k.length);
check("met lage zekerheid en 'na de meetfix'", rood.filter((x) => x.soort === "rendement_verkopen" || x.soort === "budgetverlies").every((x) => x.zekerheid === "laag") && /na de meetfix/i.test(rood.find((x) => x.soort === "budgetverlies")?.onderbouwing ?? ""));

// ── Een recente wijziging gaat voor ─────────────────────────────────────────
const gewijzigd = bouwKansen(basis({ wijzigingen: new Map([[ALFA.toLowerCase(), { datum: "2026-12-01", soorten: ["budget van 425 naar 65"] }]]) }));
const tofKans = gewijzigd.find((x) => x.soort === "budgetverlies");
check("een kans op een campagne die op 1 december gewijzigd is: aangehouden tot 15 december", tofKans?.aangehouden?.vanaf === "2026-12-15" && /draait die wijziging niet terug/.test(tofKans.aangehouden.reden), JSON.stringify(tofKans?.aangehouden));
check("een aangehouden budgetkans vraagt niet meer om extra budget, maar naar de wijziging", !!tofKans && !/meer budget/.test(tofKans.vraag) && /bedoeld als blijvend/.test(tofKans.vraag), tofKans?.vraag);
const oud = bouwKansen(basis({ wijzigingen: new Map([[ALFA.toLowerCase(), { datum: "2026-11-10", soorten: ["statuswijziging"] }]]) }));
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

// ── Jury maandrun 12 december 2026, verbeterpunten 5 en 6 ──────────────────────
// Op de oude code: geen winstgevendheid, geen break-even, plaats 5 van 9 heette "bovenste helft", en een verliespost of een
// campagne "zonder kans om op te schalen" kon toch een budgetkans krijgen.
{
  const winst = bouwKansen(basis({ marge: { fractie: 0.3, opgegeven: false } }));
  const w = winst.find((x) => x.soort === "winstgevendheid");
  check("5: winstgevendheid bovenaan, met kosten per verkoop en break-even uit de marge", winst[0]?.soort === "winstgevendheid" && !!w && /ROAS op verkopen 1,99, kosten per verkoop US\$\s3\.579, ONDER break-even bij elke marge in de band \(ROAS 2,00 \(bij 50% marge\) tot 3,33 \(bij 30% marge\)\)/.test(w.onderbouwing) && /De marge is niet opgegeven: break-even staat als band/.test(w.onderbouwing), w?.onderbouwing);
  check("5: elke rendementskans staat tegen break-even", winst.filter((x) => x.soort === "rendement_verkopen").every((x) => /\(ROAS 2,00 \(bij 50% marge\) tot 3,33 \(bij 30% marge\)\)/.test(x.onderbouwing)), winst.filter((x) => x.soort === "rendement_verkopen").map((x) => x.onderbouwing).join(" || "));
  check("5: zonder marge geen oordeel over winst", /Zonder marge is er geen break-even/.test(bouwKansen(basis()).find((x) => x.soort === "winstgevendheid")?.onderbouwing ?? ""));
  const budgetKans = k.find((x) => x.soort === "budgetverlies");
  check("6: de bovenste helft noemt de plaats (1 van 4)", !!budgetKans && /plaats 1 van 4/.test(budgetKans.onderbouwing), budgetKans?.onderbouwing);
  check("6: plaats 3 van 4 (onder floor(n/2)) is niet de bovenste helft", !k.some((x) => x.soort === "budgetverlies" && /plaats [34] van 4/.test(x.onderbouwing)));
  const zonder = bouwKansen(basis({ geenSchaalkans: new Map([[budgetKans?.object.toLowerCase() ?? "", "verliespost"]]) }));
  check("6: een campagne die een diagnose geen schaalkans geeft, krijgt geen budgetkans", !!budgetKans && !zonder.some((x) => x.soort === "budgetverlies" && x.object === budgetKans.object));
}

// ── Review ronde 3 ──────────────────────────────────────────────────────────
// K1: een lege verzameling (het account heeft geen enkele doelgroeprij) is niet gemeten; de tekst is een vraag.
check("K1: een lege verzameling geeft geen doelgroepkans", !bouwKansen(basis({ campagnesMetDoelgroep: new Set<string>() })).some((x) => x.soort === "search_zonder_doelgroep"));
check("K1: de doelgroepkans stelt niets vast dat de sync niet ziet", !!doelgroep && !/geen enkele doelgroep/.test(doelgroep.onderbouwing) && /advertentiegroepniveau/.test(doelgroep.onderbouwing) && /^Klopt het/.test(doelgroep.vraag), doelgroep?.onderbouwing);
check("K1: campagnesMetDoelgroepUit: geen rijen is null", campagnesMetDoelgroepUit([], { afgekapt: false, beschikbaar: true }) === null);
check("K1: campagnesMetDoelgroepUit: dimensie niet beschikbaar is null, ook met rijen", campagnesMetDoelgroepUit([{ campaign_name: BETA_C }], { afgekapt: false, beschikbaar: false }) === null);
check("K1: campagnesMetDoelgroepUit: afgekapt is null", campagnesMetDoelgroepUit([{ campaign_name: BETA_C }], { afgekapt: true, beschikbaar: true }) === null);
check("K1: campagnesMetDoelgroepUit: rijen geven de namen", campagnesMetDoelgroepUit([{ campaign_name: BETA_C }, { campaign_name: " " }], { afgekapt: false, beschikbaar: null })?.has(BETA_C) === true);

// Klein 1: met de categorie van de actie telt een goedkope aankoop als verkoop, en een dure lead niet.
{
  const acties = [
    { conversion_action_id: "1", name: "Aankoop web", category: "PURCHASE" },
    { conversion_action_id: "2", name: "Offerte", category: "SUBMIT_LEAD_FORM" },
  ];
  const rijen = maanden.flatMap((m) => [
    { month: `${m}-01`, campaign_name: ALFA, conversion_action_id: "1", conversion_action_name: "Aankoop web", conversions: 300, conversions_value: 4800 },
    { month: `${m}-01`, campaign_name: BETA_C, conversion_action_id: "1", conversion_action_name: "Aankoop web", conversions: 100, conversions_value: 1600 },
    { month: `${m}-01`, campaign_name: BETA_C, conversion_action_id: "2", conversion_action_name: "Offerte", conversions: 4, conversions_value: 4000 },
  ]);
  const zonder = rendementOpVerkopen({ focusMaand: "2026-11", campagnes, actieMaanden: rijen });
  const met = rendementOpVerkopen({ focusMaand: "2026-11", campagnes, actieMaanden: rijen, acties });
  check("klein 1: zonder categorie zijn aankopen van 16 geen verkoop, en is een offerte van 1.000 er wel een (de oude grens)", zonder.totaalVerkopen === 24, String(zonder.totaalVerkopen));
  check("klein 1: met de categorie tellen de aankopen van 16, en de offerte niet", met.totaalVerkopen === 2400 && met.rijen.find((x) => x.campagne === BETA_C)?.waarde === 9600, `${met.totaalVerkopen} ${met.rijen.map((x) => `${x.campagne} ${x.waarde}`).join(" | ")}`);
  check("klein 1: een PURCHASE met een plaatshouderwaarde (1 per conversie) telt niet", verkoopTeller(acties)({ conversion_action_id: "1", conversions: 10, conversions_value: 10 }) === false);
  check("klein 1: een actie met categorie DEFAULT valt terug op de grens per conversie", verkoopTeller([{ conversion_action_id: "9", category: "DEFAULT" }])({ conversion_action_id: "9", conversions: 1, conversions_value: 900 }) === true);
  check("klein 1: de rangorde ontstaat met de categorie, ook zonder dure orders", bouwKansen(basis({ actieMaanden: rijen, acties })).some((x) => x.soort === "rendement_verkopen"));
}

// Klein 2: een oudere wijziging in de focusmaand houdt de kans niet aan, maar staat wel in de onderbouwing.
{
  const nov = bouwKansen(basis({ wijzigingen: new Map([[ALFA.toLowerCase(), { datum: "2026-11-10", soorten: ["budget van 400 naar 200"] }]]) }));
  const b = nov.find((x) => x.soort === "budgetverlies");
  check("klein 2: een wijziging op 10 november staat in de onderbouwing van de budgetkans", !!b && !b.aangehouden && /2026-11-10 gewijzigd \(budget van 400 naar 200\)/.test(b.onderbouwing), b?.onderbouwing);
  const okt = bouwKansen(basis({ wijzigingen: new Map([[ALFA.toLowerCase(), { datum: "2026-10-20", soorten: ["budget"] }]]) }));
  check("klein 2: een wijziging vóór de focusmaand niet", !/gewijzigd/.test(okt.find((x) => x.soort === "budgetverlies")?.onderbouwing ?? "x gewijzigd"));
}

// Klein 3: geen vaste "na de piek", en geen budgetkans naast een budgetactie op dezelfde campagne.
check("klein 3: de budgetvraag zegt niet 'na de piek'", !!budget && !/na de piek/.test(budget.vraag), budget?.vraag);
check("klein 3: een budgetactie in de tabel verdringt de budgetkans", !bouwKansen(basis({ budgetActieCampagnes: new Set([ALFA.toLowerCase()]) })).some((x) => x.soort === "budgetverlies"));

// ── Jury maandrun 17 december 2026, verbeterpunt 1 (fout a) ──────────────────
// Een verkoopactie die pas in juli begint: juni had kosten maar geen verkoopmeting. Het vaste blok van zes maanden nam juni
// mee, de ROAS zakte onder break-even en de twee beste campagnes heetten "verlies". Op de oude code faalt elk blok: het
// venster begon in juni, het oordeel was één drempel en "verlies", en een oordeel dat bij een maand minder omdraait, bleef.
{
  const zes = ["2026-06", "2026-07", "2026-08", "2026-09", "2026-10", "2026-11"];
  const kosten = zes.flatMap((m) => [
    { month: `${m}-01`, campaign_name: "Search Een", campaign_type: "SEARCH", cost: 1000 },
    { month: `${m}-01`, campaign_name: "Search Twee", campaign_type: "SEARCH", cost: 1000 },
  ]);
  const verkoopRij = (m: string, c: string, w: number) => ({ month: `${m}-01`, campaign_name: c, conversion_action_name: "Verkoop import", conversions: 1, conversions_value: w });
  const lead = zes.map((m) => ({ month: `${m}-01`, campaign_name: "Search Een", conversion_action_name: "Belverzoek", conversions: 10, conversions_value: 0 }));
  const vanafJuli = (waardeEen: (m: string) => number) => [...lead, ...zes.slice(1).flatMap((m) => [verkoopRij(m, "Search Een", waardeEen(m)), verkoopRij(m, "Search Twee", 1500)])];
  const invoer = (actieMaanden: KansenInvoer["actieMaanden"], marge: KansenInvoer["marge"]): KansenInvoer => ({
    focusMaand: "2026-11", valuta: "USD", campagnes: kosten, actieMaanden, metingRood: true, vandaag: "2026-12-17", marge,
  });
  const a = rendementOpVerkopen(invoer(vanafJuli(() => 3700), null));
  check("17-1a: het venster begint bij de eerste maand met verkopen (juli), niet bij juni", a.venster?.van === "2026-07" && a.ingekort, JSON.stringify(a.venster));
  const ka = bouwKansen(invoer(vanafJuli(() => 3700), { fractie: 0.3, opgegeven: true }));
  const een = ka.find((x) => x.soort === "rendement_verkopen" && x.object === "Search Een");
  check("17-1a: de beste campagne (ROAS 3,70 over juli t/m november) staat boven break-even, niet 'verlies'", !!een && /ROAS op verkopen 3,70/.test(een.onderbouwing) && /boven break-even/.test(een.onderbouwing) && !/verlies/.test(een.onderbouwing), een?.onderbouwing);
  const acc = ka.find((x) => x.soort === "winstgevendheid");
  check("17-1a: het label zegt wat het venster is (vanaf de eerste maand met gemeten verkopen van de actie)", !!acc && /Over juli 2026 t\/m november 2026 \(vanaf de eerste maand met gemeten verkopen van "Verkoop import", dat 100% van de verkoopwaarde draagt\)/.test(acc.onderbouwing), acc?.onderbouwing);

  // Review 17 december 2026: de echte situatie heeft naast de verkoopimport een KLEINE tweede verkoopactie die al eerder
  // een paar verkopen had (en in juni niets). De eerste verkoop over alle acties samen viel vóór het blok en juni bleef
  // in het venster. Het venster volgt de actie die in het blok de verkoopwaarde draagt.
  const webshop = (m: string, w: number) => ({ month: `${m}-01`, campaign_name: "Search Twee", conversion_action_name: "Webwinkel aankoop", conversions: 1, conversions_value: w });
  const metKleine = [webshop("2026-01", 900), webshop("2026-03", 700), webshop("2026-05", 800), webshop("2026-09", 600), ...vanafJuli(() => 3700)];
  const b = rendementOpVerkopen(invoer(metKleine, null));
  check("17-1b: een kleine tweede verkoopactie met eerdere verkopen houdt juni niet in het venster", b.venster?.van === "2026-07" && b.ingekort && b.drager?.actie === "Verkoop import", JSON.stringify({ v: b.venster, d: b.drager }));
  const wv = waardeUitVerkopen({ focusMaand: "2026-11", actieMaanden: metKleine });
  check("17-1b: de waarde komt 'sinds juli' uit verkopen, niet sinds juni (een maand zonder de verkoopactie)", wv?.sinds === "2026-07", JSON.stringify(wv));

  // Tegenvoorbeeld: had de actie die de waarde draagt zelf al vóór het blok verkopen, dan bestaat ze al en blijft het blok.
  const eerder = [verkoopRij("2026-01", "Search Een", 3000), ...vanafJuli(() => 3700)];
  const bb0 = rendementOpVerkopen(invoer(eerder, null));
  check("17-1b tegenvoorbeeld: een dragende verkoopactie die al voor het blok bestond, houdt het blok van zes maanden", bb0.venster?.van === "2026-06" && !bb0.ingekort, JSON.stringify(bb0.venster));

  // Gevoeligheid: over juli t/m november 3,40 (boven 3,33), zonder juli 3,33- (onder): geen oordeel.
  const gevoelig = bouwKansen(invoer(vanafJuli((m) => (m === "2026-11" ? 2200 : 3700)), { fractie: 0.3, opgegeven: true }));
  const g = gevoelig.find((x) => x.soort === "rendement_verkopen" && x.object === "Search Een");
  // Jury maandrun 19 december 2026, punt 5: een hogere ROAS heette "rond break-even" en een lagere "boven". Boven de hele band blijft "boven",
  // maar "wankel": de intentie van 17-1c (geen hard oordeel over winst of verlies) blijft, het woord "rond" niet.
  check("17-1c: een oordeel dat bij een maand minder omdraait, is 'boven, maar wankel', geen winst of verlies", !!g && /boven break-even, maar wankel/.test(g.onderbouwing) && /geen hard oordeel over winst of verlies/.test(g.onderbouwing) && !/ONDER|rond break-even|verlies,/.test(g.onderbouwing), g?.onderbouwing);

  // Review 17 december 2026: alleen boven <-> onder is omdraaien. Over juli t/m november 3,40 (boven de hele band, 3,33);
  // zonder juli 3,25 (in de band), zonder november 4,00: nergens onder, dus het oordeel blijft "boven".
  const inBand = bouwKansen(invoer(vanafJuli((m) => (m === "2026-11" ? 1000 : 4000)), { fractie: 0.3, opgegeven: false }));
  const ib = inBand.find((x) => x.soort === "rendement_verkopen" && x.object === "Search Een");
  check("17-1c: een variant die in de band valt, maakt van 'boven' geen 'rond break-even'", !!ib && /ROAS op verkopen 3,40/.test(ib.onderbouwing) && /, boven break-even \(ROAS 2,00 \(bij 50% marge\) tot 3,33/.test(ib.onderbouwing) && !/rond break-even/.test(ib.onderbouwing), ib?.onderbouwing);

  // Bandbreedte bij een onbekende marge: ROAS 2,50 ligt tussen 2,00 (50%) en 3,33 (30%): geen vonnis.
  const band = bouwKansen(invoer(vanafJuli(() => 2500), { fractie: 0.3, opgegeven: false }));
  const bb = band.find((x) => x.soort === "rendement_verkopen" && x.object === "Search Een");
  check("17-1d: bij een aangenomen marge een band (30 tot 50%), en ertussen geen 'verlies'", !!bb && /\(ROAS 2,00 \(bij 50% marge\) tot 3,33 \(bij 30% marge\)\)/.test(bb.onderbouwing) && /break-even bij een marge van 40%/.test(bb.onderbouwing) && !/verlies/.test(bb.onderbouwing), bb?.onderbouwing);
  const twee = band.find((x) => x.soort === "rendement_verkopen" && x.object === "Search Twee");
  check("17-1d: onder de hele band (ROAS 1,50) wel onder break-even, met de grens erbij", !!twee && /ONDER break-even bij elke marge in de band/.test(twee.onderbouwing) && /tenzij de marge hoger is dan 50%/.test(twee.onderbouwing), twee?.onderbouwing);
}

console.log(`kansen: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
