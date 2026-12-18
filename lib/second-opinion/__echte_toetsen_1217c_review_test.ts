// De review van de echte toetsen (Second Opinion, derde ronde, 17 december 2026). Geen netwerk, geen database
// (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__echte_toetsen_1217c_review_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De review vond in de echte toetsen van de derde ronde:
//   1. #35 telde een lijst ZONDER naam als "algemene lijst" (alle bezoekers): een Onvoldoende op een aanname.
//   2. #35 gaf weer een oordeel onder 80% dekking (de jury van de tweede ronde wees "een conclusie op 38%" af).
//   3. #40 noemde afgelopen experimenten "campagnes met een verstreken einddatum: ruim ze op", en een echte verstreken
//      einddatum hield "Goed" niet tegen.
//   4. kaleNaam haalde elk woord weg dat met een maandafkorting begint ("Decor", "Market"): een herstart tussen twee
//      campagnes die niets met elkaar te maken hebben.
//   5. Een seizoenscampagne ("Spring Sale") telde als losse proef, en #40 telde de overlap van #27 en het merk van #23 mee
//      samen als twee signalen naar Onvoldoende (feiten die #27 en #23 al beoordelen): nu samen hoogstens één.
//   6. "Goed" in #40 zei "geen losse proeven" terwijl er precies één was.
//   8. #20 werd Onvoldoende bij meer dan de helft onvolledige RSA's: een nieuwe regel zonder vraag of besluit.
//  10. feedDuplicaten had de prijs in de sleutel: een afwijkende prijs in de oude feed viel erbuiten.
//  11. Nieuwe constanten en functies stonden tussen een JSDoc en zijn functie.
// (7, 9 en de tekst van 10 staan in __echte_toetsen_1217c_test.ts, op Zitwerk; 2 ook in __jury_1217_test.ts.)
// Alles hieronder is VERZONNEN ("Kastwerk", "Haardwerk", "Lampwerk"). Elke check faalt op 8f7693d.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { campagneLopen, herstarts, korteProeven, feedDuplicaten } from "./echte-toetsen";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const VERS = "2026-12-17T07:10:00Z";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

function camp(klant: string, campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) {
  return {
    client_id: klant, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS, ...extra,
  };
}

type Reeks = Record<string, (m: string) => [number, number, number] | null>;

const AANKOOP = { conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true };

function zaai(sb: FakeSupabase, klant: string, naam: string, reeks: Reeks, metadata: Record<string, unknown>[], typeVan: (c: string) => string) {
  sb.seed("accounts", [{ client_id: klant, name: naam, source: "google-ads", external_id: klant.replace("gads-", ""), agency_id: null, currency: "EUR" }]);
  const hist: Record<string, unknown>[] = [];
  const actie: Record<string, unknown>[] = [];
  for (const month of MAANDEN) {
    for (const [c, f] of Object.entries(reeks)) {
      const r = f(month);
      if (!r) continue;
      hist.push({ client_id: klant, month, campaign_id: c, campaign_name: c, campaign_type: typeVan(c), cost: r[0], conversions: r[1], conversions_value: r[2] });
      if (r[1] > 0) actie.push({ client_id: klant, month, campaign_id: c, campaign_name: c, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: r[1], conversions_value: r[2], all_conversions: r[1] });
    }
  }
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((month) => {
    const rij = hist.filter((h) => h.month === month);
    return { client_id: klant, month, cost: rij.reduce((s, h) => s + Number(h.cost), 0), conversions: rij.reduce((s, h) => s + Number(h.conversions), 0), conversions_value: rij.reduce((s, h) => s + Number(h.conversions_value), 0) };
  }));
  sb.seed("ads_campaign_metadata", metadata);
  sb.seed("ads_conversion_actions", [{ client_id: klant, ...AANKOOP }]);
  sb.seed("ads_conversion_action_monthly", actie);
}

async function audit(sb: FakeSupabase, klant: string) {
  const result = await runSecondOpinionAudit(sb as never, klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  return (id: number) => result.rows.find((r) => r.templateId === id)!;
}

// ── Kastwerk: remarketing met een lijst zonder naam, volle dekking; acht afgelopen experimenten of één verstreken einddatum ──

const K = "gads-9990017201";
const KZ = "Zoek | Kasten";
const KRM = "Remarketing | Kasten";

async function kastwerk(o: { alleenZonderNaam?: boolean; verstreken?: boolean }) {
  const sb = new FakeSupabase();
  const per = { "2026-09-01": 520, "2026-10-01": 520, [NOV]: 534 } as Record<string, number>;
  zaai(sb, K, "Kastwerk", {
    [KZ]: (m) => (m >= "2025-12-01" ? [3000, 30, 15000] : null),
    [KRM]: (m) => (per[m] != null ? [per[m], 1, 300] : null),
  }, [
    camp(K, KZ, "SEARCH", "MAXIMIZE_CONVERSION_VALUE"),
    camp(K, KRM, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS", { start_date_time: "2026-09-01 00:00:00" }),
    // Proefvarianten van experimenten van lang geleden: ingeschakeld, einddatum voorbij.
    ...Array.from({ length: 8 }, (_, i) => camp(K, `${KZ} [proef ${i + 1}]`, "SEARCH", "MAXIMIZE_CONVERSIONS", { serving_status: "ENDED", experiment_type: "EXPERIMENT" })),
    ...(o.verstreken ? [camp(K, "Zoek | Oude kasten", "SEARCH", "MANUAL_CPC", { serving_status: "ENDED" })] : []),
  ], (c) => (c.startsWith("Zoek") ? "SEARCH" : "DEMAND_GEN"));
  // Alle kosten van de remarketing staan op een lijst (dekking 100%): alle bezoekers 56%, een lijst zonder naam 44%, een
  // gerichte lijst bijna niets. Met alleenZonderNaam: één lijst, zonder naam.
  const rijen = o.alleenZonderNaam
    ? [{ month: "2026-09-01", audience_name: "", cost: 520 }, { month: "2026-10-01", audience_name: "", cost: 520 }, { month: NOV, audience_name: "", cost: 534 }]
    : [
      { month: "2026-09-01", audience_name: "All visitors (AdWords)", cost: 300 }, { month: "2026-10-01", audience_name: "All visitors (AdWords)", cost: 290 }, { month: NOV, audience_name: "All visitors (AdWords)", cost: 290 },
      { month: "2026-09-01", audience_name: "", cost: 220 }, { month: "2026-10-01", audience_name: "", cost: 225 }, { month: NOV, audience_name: "", cost: 240 },
      { month: NOV, audience_name: "Winkelwagen 7 dagen", cost: 9 },
    ];
  sb.seed("ads_audience_performance_monthly", rijen.map((r, i) => ({ id: i + 1, client_id: K, campaign_name: KRM, audience_type: "REMARKETING", conversions: 0, ...r })));
  return audit(sb, K);
}

// ── Haardwerk: een herstart, een PMax die vooral op merk draait (#23) en twee PMax-campagnes met dezelfde producten (#27) ──

const H = "gads-9990017202";
const HZ1 = "Zoek | Haarden";
const HZ2 = "Zoek | Haarden #2";
const HP = "PMax | Haarden";
const HA = "PMax | Alles";

async function haardwerk() {
  const sb = new FakeSupabase();
  zaai(sb, H, "Haardwerk", {
    [HZ1]: (m) => (m >= "2025-12-01" && m <= "2026-07-01" ? [1000, 10, 5000] : null),
    [HZ2]: (m) => (m >= "2026-09-01" ? [1000, 10, 5000] : null),
    [HP]: (m) => (m >= "2025-12-01" ? [2000, 20, 12000] : null),
    [HA]: (m) => (m >= "2025-12-01" ? [1000, 10, 5000] : null),
  }, [
    camp(H, HZ2, "SEARCH", "MAXIMIZE_CONVERSION_VALUE", { start_date_time: "2026-09-01 00:00:00" }),
    camp(H, HP, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { shopping_merchant_id: "88" }),
    camp(H, HA, "PERFORMANCE_MAX", "MAXIMIZE_CONVERSION_VALUE", { shopping_merchant_id: "88" }),
  ], (c) => (c.startsWith("Zoek") ? "SEARCH" : "PERFORMANCE_MAX"));
  sb.seed("ads_pmax_search_terms_monthly", [[HP, "haardwerk kopen", 900, 5000], [HP, "haardwerk", 100, 900]]
    .map(([campaign_name, search_term, cost, conversions_value]) => ({ client_id: H, month: NOV, campaign_id: campaign_name, campaign_name, search_term, impressions: 100, clicks: 10, cost, conversions: 1, conversions_value })));
  // Dezelfde vijf producten in beide PMax-campagnes.
  sb.seed("ads_product_performance_monthly", [HP, HA].flatMap((campaign_name, j) => Array.from({ length: 5 }, (_, i) => ({
    id: j * 10 + i + 1, client_id: H, month: NOV, campaign_name, campaign_type: "PERFORMANCE_MAX", product_id: `h${i}`, product_title: `Haard ${i}`, cost: 200, conversions: 2, roas: 5,
  }))));
  return audit(sb, H);
}

// ── Lampwerk: één echte korte proef, een voorjaarsactie, RSA's met te weinig koppen, zoekwoorden die zelden vertonen ──

const L = "gads-9990017203";
const LZ = "Zoek | Lampen";

async function lampwerk() {
  const sb = new FakeSupabase();
  zaai(sb, L, "Lampwerk", {
    [LZ]: (m) => (m >= "2025-12-01" ? [2000, 20, 9000] : null),
    "Zoek | Proef dimmers": (m) => (m === "2026-03-01" || m === "2026-04-01" ? [200, 1, 400] : null),
    "Zoek | Spring Sale": (m) => (m === "2026-04-01" || m === "2026-05-01" ? [300, 3, 1200] : null),
  }, [camp(L, LZ, "SEARCH", "MAXIMIZE_CONVERSION_VALUE")], () => "SEARCH");
  // Drie RSA's, twee met maar drie koppen; de sterkte is niet bekend.
  const koppen = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => `Kop ${i}`));
  sb.seed("ads_creative_performance", [3, 3, 15].map((n, i) => ({ client_id: L, month: NOV, ad_id: `l${i}`, campaign_name: LZ, ad_group_name: "Lampen", ad_type: "RESPONSIVE_SEARCH_AD", headlines: koppen(n), descriptions: JSON.stringify(["Een", "Twee", "Drie", "Vier"]), impressions: 1000, cost: 100, final_urls: "[]" })));
  // Tien zoekwoorden, alleen phrase (geen paren), de helft op "zelden vertoond".
  sb.seed("ads_keyword_inventaris", Array.from({ length: 10 }, (_, i) => ({
    client_id: L, campaign_name: LZ, ad_group_name: "Lampen", ad_group_id: "g1", keyword_id: `k${i}`, keyword_text: `lamp ${i}`, match_type: "PHRASE",
    campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 7, primary_status_reasons: i < 5 ? "AD_GROUP_CRITERION_RARELY_SERVED" : null,
  })));
  sb.seed("ads_keyword_performance_monthly", Array.from({ length: 10 }, (_, i) => ({ id: i + 1, client_id: L, month: NOV, keyword_text: `lamp ${i}`, campaign_name: LZ, ad_group_name: "Lampen", match_type: "PHRASE", impressions: 100, clicks: 10, cost: 200, conversions: 2, quality_score: 7 })));
  return audit(sb, L);
}

async function main() {
  console.log("1 en 2. #35: een lijst zonder naam is onbekend, niet algemeen");
  {
    const k = await kastwerk({});
    const r35 = k(35);
    check("R1a #35 is geen Onvoldoende als alleen 'All visitors' (56%) algemeen is en de rest op een lijst zonder naam staat", r35.score !== "Onvoldoende" && /56% van de lijstkosten gaat naar algemene lijsten \(All visitors \(AdWords\)\)/.test(r35.comments), `${r35.score}: ${r35.comments}`);
    check("R1b #35 noemt de lijst zonder naam apart, als onbekend", /zonder naam in de data: wat daar in zit, is niet te zien/.test(r35.comments) && !/algemene lijsten \([^)]*lijst zonder naam/.test(r35.comments), r35.comments);
    const z = await kastwerk({ alleenZonderNaam: true });
    const z35 = z(35);
    // Eén lijst blijft "geen segmentatie" (dat oordeel stond er al en hangt niet aan de naam); het advies over algemene
    // lijsten hoort er niet bij.
    check("R1c #35 met alleen een lijst zonder naam: niet 'alleen algemene lijsten' en geen advies over alle bezoekers", !/alleen algemene lijsten/.test(z35.comments) && !/alle bezoekers hoogstens als vangnet/.test(z35.comments) && /Geen van de lijsten heeft een naam/.test(z35.comments), `${z35.score}: ${z35.comments}`);

    console.log("3. #40: afgelopen experimenten zijn geen verstreken einddatums; een echte houdt Goed tegen");
    const r40 = k(40);
    check("R3a #40 noemt de acht proefvarianten experimenten en zegt niet 'ruim ze op'", /8 afgelopen experiment\(en\)/.test(r40.comments) && !/verstreken einddatum: ruim ze op/.test(r40.comments), r40.comments);
    const v = await kastwerk({ verstreken: true });
    const v40 = v(40);
    check("R3b #40 met een echte verstreken einddatum: 'ruim ze op' en dan niet Goed", /1 campagne\(s\) staan nog ingeschakeld met een verstreken einddatum: ruim ze op/.test(v40.comments) && v40.score !== "Goed", `${v40.score}: ${v40.comments}`);
  }

  console.log("4. Een woord dat met een maandafkorting begint, is geen maand");
  {
    const lopen = campagneLopen([
      ...["2026-01-01", "2026-02-01", "2026-03-01", "2026-04-01"].map((month) => ({ campaign_name: "PMax - Decor", campaign_type: "PERFORMANCE_MAX", month, cost: 100 })),
      ...["2026-05-01", "2026-06-01", "2026-07-01", "2026-08-01", "2026-09-01", "2026-10-01", "2026-11-01"].map((month) => ({ campaign_name: "PMax - Market", campaign_type: "PERFORMANCE_MAX", month, cost: 100 })),
      ...["2026-01-01", "2026-02-01", "2026-03-01"].map((month) => ({ campaign_name: "Zoek | Banken januari 2026", campaign_type: "SEARCH", month, cost: 100 })),
      ...["2026-05-01", "2026-06-01", "2026-11-01"].map((month) => ({ campaign_name: "Zoek | Banken mei 2026", campaign_type: "SEARCH", month, cost: 100 })),
      // Met liggende streepjes: de maand is ook dan een los woord.
      ...["2026-01-01", "2026-02-01"].map((month) => ({ campaign_name: "Display_Stoelen_januari", campaign_type: "DISPLAY", month, cost: 100 })),
      ...["2026-04-01", "2026-11-01"].map((month) => ({ campaign_name: "Display_Stoelen_april", campaign_type: "DISPLAY", month, cost: 100 })),
    ]);
    const her = herstarts(lopen, "2025-12-01", NOV).map((h) => `${h.oud.naam} -> ${h.nieuw.naam}`);
    check("R4 'PMax - Decor' naar 'PMax - Market' is geen herstart; een maandnaam als los woord valt wel weg", !her.includes("PMax - Decor -> PMax - Market") && her.includes("Zoek | Banken januari 2026 -> Zoek | Banken mei 2026") && her.includes("Display_Stoelen_januari -> Display_Stoelen_april"), JSON.stringify(her));
  }

  console.log("5. Een seizoensactie is geen proef; de overlap en het merk tellen samen hoogstens één keer naar Onvoldoende");
  {
    const lopen = campagneLopen([
      { campaign_name: "Search | Spring Sale", campaign_type: "SEARCH", month: "2026-04-01", cost: 100 }, { campaign_name: "Search | Spring Sale", campaign_type: "SEARCH", month: "2026-05-01", cost: 100 },
      { campaign_name: "Search | Proef", campaign_type: "SEARCH", month: "2026-04-01", cost: 100 },
    ]);
    check("R5a korteProeven telt 'Spring Sale' niet", korteProeven(lopen, "2025-12-01", NOV).map((l) => l.naam).join() === "Search | Proef");
    const h40 = (await haardwerk())(40);
    // Overlap (#27) en merk (#23) samen tellen één keer: herstart + één = twee signalen, dus Voldoende (was drie, Onvoldoende).
    check("R5b #40 met een herstart, het merk via PMax (#23) en productoverlap (#27): Voldoende, niet Onvoldoende", h40.score === "Voldoende" && /Opnieuw opgezet/.test(h40.comments) && /zie #23/.test(h40.comments) && /zie #27/.test(h40.comments), `${h40.score}: ${h40.comments}`);
  }

  console.log("6, 8 en 9. Lampwerk: één proef, onvolledige RSA's, zelden vertoond");
  {
    const l = await lampwerk();
    const l40 = l(40);
    check("R6 #40 Goed bij één proef zegt niet 'geen losse proeven' en noemt de proef", l40.score === "Goed" && /Eén korte proef/.test(l40.comments) && /Zoek \| Proef dimmers/.test(l40.comments) && !/Geen herstarts, losse proeven/.test(l40.comments) && !/Spring Sale \(/.test(l40.comments), `${l40.score}: ${l40.comments}`);
    const l20 = l(20);
    check("R8 #20 met twee van de drie RSA's onvolledig en onbekende sterkte blijft Voldoende", l20.score === "Voldoende" && /2 onvolledig/.test(l20.comments), `${l20.score}: ${l20.comments}`);
    const l14 = l(14);
    check("R9 #14 legt 'zelden vertoond' uit als weinig zoekvolume", /"zelden vertoond" \(weinig zoekvolume\)/.test(l14.comments) && !/naar een ander zoekwoord/.test(l14.comments), l14.comments);
  }

  console.log("10. Dubbele producten met een andere prijs");
  {
    const d = feedDuplicaten([
      { item_id: "oud-1", title: "Lamp Rond", price: 49 }, { item_id: "shopify_nl_1_2", title: "Lamp Rond", price: 45 },
      { item_id: "oud-2", title: "Lamp Vierkant", price: 60 }, { item_id: "shopify_nl_3_4", title: "Lamp Vierkant", price: 60 },
    ]);
    check("R10 feedDuplicaten telt een afwijkende prijs mee en zegt hoeveel", d.groepen === 2 && (d as { andereprijs?: number }).andereprijs === 1, JSON.stringify(d));
  }

  console.log("11. Elke JSDoc staat direct boven zijn eigen functie");
  {
    const bron = readFileSync(join(__dirname, "evaluator.ts"), "utf8");
    const docVoor = (kop: string) => {
      const i = bron.indexOf(kop);
      const eind = bron.lastIndexOf("*/", i);
      const begin = bron.lastIndexOf("/**", eind);
      return i >= 0 && bron.slice(eind + 2, i).trim() === "" ? bron.slice(begin, eind) : "";
    };
    check("R11a de JSDoc van feedGezondheid staat boven feedGezondheid", /De feed uit ads_shopping_products/.test(docVoor("export function feedGezondheid(")));
    check("R11b de JSDoc van zoekwoordStructuur staat boven zoekwoordStructuur", /De structuur van de zoekwoorden/.test(docVoor("function zoekwoordStructuur(")));
    check("R11c de JSDoc van doelgroepLijsten staat boven doelgroepLijsten", /de doelgroeplijsten met kosten/.test(docVoor("function doelgroepLijsten(")));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
