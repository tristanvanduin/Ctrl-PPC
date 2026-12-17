// De review van 17 december 2026 op de reparatie van #11, #12, #25, #47 en #48 (verbeterplan punten 4, 5 en 6). Geen
// netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__bieden_budget_review_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De review vond op de eerste versie van die reparatie (9fa821d):
//   1. #12 in een webshop: een campagne met ROAS 0 of onder 1 heette "onder het accountrendement ... hangt van de marge af",
//      zonder bedrag, en een campagne zonder één conversie kreeg "stel eerst een doel-ROAS in". Onder een ROAS van 1 is het
//      verlies bij elke marge.
//   2. #11 zonder verkoopmeting: een account helemaal op Klikken maximaliseren (of Enhanced CPC, CPV, vertoningsaandeel)
//      kreeg "Goed" met "elke campagne met kosten biedt op conversies"; en "haalt haar doel" stond er ook als een doel
//      niet te toetsen was.
//   3. #12 op de verkopen: een campagne met twee verkopen stond onder "nog geen oordeel" en onder "eerst het bod" (met een
//      doel-CPA op leads); een campagne met een verlaagd budget ook onder "nog geen oordeel". #11 raadde "Conversiewaarde
//      maximaliseren zonder doel" aan en meldde datzelfde als probleem.
//   4. #12: genoeg volume met een rendement tussen de helft en het account heette "nog niet te beoordelen".
//   8. #47 gaf "Niet beoordeeld" waar #25 en #48 "Niet van toepassing" gaven (alleen gestopte PMax).
//   9. De apparatenlijst toonde ruis ("tv US$0 (ROAS 0,00×)").
//   7. De assetdekking telt een asset in twee groepen nu in elke groep, ook op de dashboardkaart.
// Elk blok faalt op 9fa821d (blok 7 ook op 5ae3399, waar een gedeelde asset maar in één groep telde). VERZONNEN accounts:
// geen cijfers of namen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { analyseerAssetdekking } from "../pmax/assetdekking";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-17";
const NOV = "2026-11-01";
const DEC = "2026-12-01";
const VERS = "2026-12-17T07:10:00Z";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

interface Actie { id: string; naam: string; categorie: string }

interface Campagne {
  naam: string;
  type?: string;
  strategie: string;
  doel?: number;
  budget?: number;
  status?: string;
  /** Kosten per maand (elke maand gelijk). */
  kosten: number;
  /** Per actie-id: [conversies, waarde] per maand. */
  acties: Record<string, [number, number]>;
  budgetVerlies?: number;
}

interface Account {
  klant: string;
  naam: string;
  acties: Actie[];
  campagnes: Campagne[];
  apparaten?: Array<{ device: string; cost: number; conversions: number; conversions_value: number }>;
  assetGroepen?: Array<Record<string, unknown>>;
}

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "USD" }]);
  const conv = (c: Campagne) => Object.values(c.acties).reduce((s, [n]) => s + n, 0);
  const waarde = (c: Campagne) => Object.values(c.acties).reduce((s, [, w]) => s + w, 0);
  const som = (f: (c: Campagne) => number) => a.campagnes.reduce((s, c) => s + f(c), 0);
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => month === DEC
    ? { client_id: a.klant, month, cost: som((c) => c.kosten) / 2, conversions: som(conv) / 2, conversions_value: som(waarde) / 2 }
    : { client_id: a.klant, month, cost: som((c) => c.kosten), conversions: som(conv), conversions_value: som(waarde) }));
  sb.seed("ads_conversion_actions", a.acties.map((x) => ({ client_id: a.klant, conversion_action_id: x.id, name: x.naam, category: x.categorie, status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true })));
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => a.campagnes.flatMap((c) => Object.entries(c.acties).map(([id, [n, w]]) => ({
    client_id: a.klant, month, campaign_id: c.naam, campaign_name: c.naam, conversion_action_id: id, conversion_action_name: a.acties.find((x) => x.id === id)!.naam, conversions: n, conversions_value: w, all_conversions: n,
  })))));
  sb.seed("ads_campaign_metadata", a.campagnes.map((c) => ({
    client_id: a.klant, campaign_id: c.naam, campaign_name: c.naam, campaign_type: c.type ?? "SEARCH", bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doel ? "campagne" : "geen", bidding_strategy_system_status: "ENABLED", budget_amount: c.budget ?? 500, budget_recommended: null, budget_period: "DAILY",
    serving_status: c.status ?? "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null,
    geo_target_positive: "PRESENCE", start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS,
  })));
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).flatMap((month) => a.campagnes.map((c) => ({
    client_id: a.klant, month, campaign_id: c.naam, campaign_name: c.naam, campaign_type: c.type ?? "SEARCH", cost: c.kosten, conversions: conv(c), conversions_value: waarde(c),
  }))));
  sb.seed("ads_campaign_impression_share", a.campagnes.filter((c) => c.budgetVerlies != null).map((c) => ({
    client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type ?? "SEARCH", search_budget_lost_is: c.budgetVerlies, search_rank_lost_is: 0.05, daily_budget: c.budget ?? 500,
  })));
  if (a.assetGroepen) sb.seed("ads_asset_group_performance_monthly", a.assetGroepen.map((r) => ({ client_id: a.klant, month: NOV, asset_group_status: "ENABLED", impressions: 1000, ...r })));
  if (a.apparaten) sb.seed("ads_device_performance_monthly", a.apparaten.map((r) => ({ client_id: a.klant, month: NOV, level: "account", ...r })));
}

async function run(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

/** De zin in `t` die met `begin` begint, tot de volgende punt-spatie-hoofdletter. */
function zin(t: string, begin: string): string {
  const i = t.indexOf(begin);
  if (i < 0) return "";
  const rest = t.slice(i);
  const eind = rest.slice(begin.length).search(/\. [A-Z]/);
  return eind < 0 ? rest : rest.slice(0, begin.length + eind + 1);
}

const AANKOOP: Actie = { id: "1", naam: "Aankoop", categorie: "PURCHASE" };
const LEAD: Actie = { id: "2", naam: "Offerteformulier", categorie: "SUBMIT_LEAD_FORM" };

// ── Een webshop: "Lampenhuis". Account-ROAS ongeveer 2,8, account-CPA 200. ──
const lampenhuis: Account = {
  klant: "gads-9990005001", naam: "Lampenhuis", acties: [AANKOOP],
  campagnes: [
    { naam: "Zoek | Hanglampen", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 4, kosten: 5000, acties: { "1": [50, 40000] }, budgetVerlies: 0.3 },
    // Geen enkele conversie op 5.000 kosten: verlies bij elke marge, en een doel-ROAS helpt hier niet.
    { naam: "Zoek | Verspiller", strategie: "MAXIMIZE_CONVERSION_VALUE", kosten: 5000, acties: { "1": [0, 0] }, budgetVerlies: 0.4 },
    // ROAS 0,6: de waarde dekt de advertentiekosten niet.
    { naam: "Zoek | Onder een", strategie: "MANUAL_CPC", kosten: 3000, acties: { "1": [10, 1800] }, budgetVerlies: 0.35 },
    // ROAS 2: onder het account, maar boven de helft ervan, met genoeg volume.
    { naam: "Zoek | Tussenin", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 3, kosten: 3000, acties: { "1": [20, 6000] }, budgetVerlies: 0.25 },
    // ROAS 1,2: onder de helft van het account, maar boven 1 (of dat verlies is, hangt van de marge af).
    { naam: "Zoek | Laag", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 3, kosten: 2000, acties: { "1": [10, 2400] }, budgetVerlies: 0.22 },
  ],
  apparaten: [
    { device: "MOBILE", cost: 9000, conversions: 40, conversions_value: 20000 },
    { device: "DESKTOP", cost: 8900, conversions: 49, conversions_value: 29000 },
    { device: "CONNECTED_TV", cost: 0.4, conversions: 0, conversions_value: 0 },
    { device: "OTHER", cost: 99.6, conversions: 1, conversions_value: 200 },
  ],
};

// ── Een account dat verkoopt en vooral leads telt: "Bankenloods". Beoordeeld op de verkopen. ──
const bankenloods: Account = {
  klant: "gads-9990005002", naam: "Bankenloods", acties: [LEAD, AANKOOP],
  campagnes: [
    // 0,2 verkopen per maand (2,4 in twaalf maanden): nog geen oordeel, en dus ook geen bodadvies.
    { naam: "Zoek | Breed", strategie: "MAXIMIZE_CONVERSIONS", kosten: 3000, acties: { "2": [30, 0], "1": [0.2, 400] }, budgetVerlies: 0.6 },
    { naam: "Zoek | Merk", strategie: "MANUAL_CPC", kosten: 2000, acties: { "2": [20, 0], "1": [2, 9000] }, budgetVerlies: 0.4 },
    // Budget 20 per dag tegen ~100 per dag besteed: al verlaagd, en weinig verkopen.
    { naam: "Zoek | Verlaagd", strategie: "MANUAL_CPC", budget: 20, kosten: 3000, acties: { "2": [20, 0], "1": [0.2, 300] }, budgetVerlies: 0.5 },
    // Genoeg verkopen (12), verkoop-ROAS 0,5 onder het account: eerst het bod, op de verkopen.
    { naam: "Zoek | Onder", strategie: "MAXIMIZE_CONVERSIONS", kosten: 3000, acties: { "2": [30, 0], "1": [1, 1500] }, budgetVerlies: 0.3 },
  ],
};

/** Een leadaccount (formulier, geen waarde) met de gegeven strategieën. */
function leadAccount(klant: string, campagnes: Array<Pick<Campagne, "strategie" | "doel" | "kosten"> & { conversies: number }>): Account {
  return {
    klant, naam: "Dakwerkers", acties: [LEAD],
    campagnes: campagnes.map((c, i) => ({ naam: `Zoek | Dak ${i + 1}`, strategie: c.strategie, doel: c.doel, kosten: c.kosten, acties: { "2": [c.conversies, 0] } })),
  };
}

async function main() {
  console.log("1. #12 webshop: ROAS onder 1 is bewezen verlies, met bedrag; ROAS van minstens 1 hangt van de marge af");
  const l = await run(lampenhuis);
  const l12 = l.rij(12).comments;
  const verlies = zin(l12, "Niet meer budget, bewezen verlies");
  check("Verspiller (0 conversies op 5.000) is bewezen verlies", verlies.includes("Verspiller"), l12);
  check("Onder een (ROAS 0,60) is bewezen verlies", verlies.includes("Onder een"), l12);
  check("en geen van beide staat onder 'onder het accountrendement'", !/onder het accountrendement[^.]*Verspiller/.test(l12) && !/onder het accountrendement[^.]*Onder een/.test(l12), l12);
  check("Laag (ROAS 1,20) staat onder 'onder het accountrendement', niet onder verlies", zin(l12, "Niet meer budget, onder het accountrendement").includes("Laag") && !verlies.includes("Laag"), l12);
  check("het bedrag is wat de waarde niet terugverdiende: 5.000 + 1.200", l.rij(12).geldwaarde === 6200, `${l.rij(12).geldwaarde} ${l.rij(12).actie}`);
  check("Verspiller krijgt geen 'stel eerst een doel-ROAS in' (er is geen rendement om op te sturen)", !/Verspiller: stel eerst een doel-ROAS in/.test(l12), l12);

  console.log("4. #12: genoeg volume, rendement onder het account maar niet ver, is een oordeel");
  check("Tussenin (ROAS 2 tegen ~2,8) staat niet onder 'Nog niet te beoordelen'", !zin(l12, "Nog niet te beoordelen").includes("Tussenin"), l12);
  check("en wel onder 'Rendement onder dat van het account'", zin(l12, "Rendement onder dat van het account").includes("Tussenin"), l12);

  console.log("3. #12 op de verkopen: geen bodadvies zonder oordeel, geen dubbele lijsten; #11 zonder tegenspraak");
  const b = await run(bankenloods);
  const b12 = b.rij(12).comments;
  check("Bankenloods wordt op de verkopen beoordeeld", b12.includes("Beoordeeld op de verkopen"), b12);
  const weinig = zin(b12, "Minder dan 5 verkopen, nog geen oordeel");
  const bod = zin(b12, "Eerst het bod, niet het budget");
  check("Breed staat onder 'nog geen oordeel'", weinig.includes("Breed"), b12);
  check("en niet tegelijk onder 'eerst het bod'", !bod.includes("Breed"), b12);
  check("Verlaagd staat onder 'budget al verlaagd' en niet onder 'nog geen oordeel'", zin(b12, "Budget al verlaagd").includes("Verlaagd") && !weinig.includes("Verlaagd"), b12);
  check("Onder (genoeg verkopen) krijgt een lager bod, op de verkopen, geen kale doel-CPA", /Zoek \| Onder: verlaag eerst het bod[^.]*volg daarna de verkopen/.test(bod) && !bod.includes("Onder: stel eerst een doel-CPA in"), b12);

  const l11 = l.rij(11).comments;
  check("#11 noemt Conversiewaarde maximaliseren zonder doel bij weinig conversies niet als fout met 'stel een doel-ROAS in'", !/zonder doel-ROAS op '[^']*Verspiller[^']*'[^.]*: zonder doel geeft Google het hele budget uit/.test(l11) && /te weinig conversies voor een doel/.test(l11), l11);

  console.log("2. #11 zonder verkoopmeting: niet op conversies is nooit 'Goed'");
  for (const [naam, strategieen, verwacht] of [
    ["alles op Klikken maximaliseren", ["TARGET_SPEND", "TARGET_SPEND"], "Onvoldoende"],
    ["conversies en Enhanced CPC", ["MAXIMIZE_CONVERSIONS", "ENHANCED_CPC"], "Voldoende"],
    ["conversies en vertoningsaandeel", ["MAXIMIZE_CONVERSIONS", "TARGET_IMPRESSION_SHARE"], "Voldoende"],
    ["conversies en CPV", ["TARGET_CPA", "MANUAL_CPV"], "Voldoende"],
  ] as const) {
    const a = leadAccount("gads-9990005003", strategieen.map((strategie) => ({ strategie, doel: strategie === "TARGET_CPA" ? 60 : undefined, kosten: 3000, conversies: 50 })));
    const r = (await run(a)).rij(11);
    check(`${naam}: ${verwacht}, zonder 'elke campagne met kosten biedt op conversies'`, r.score === verwacht && !r.comments.includes("Elke campagne met kosten biedt op conversies"), `${r.score}: ${r.comments}`);
  }
  {
    // Twee doelcampagnes, één met 10 kosten: dat doel is niet te toetsen.
    const a = leadAccount("gads-9990005004", [{ strategie: "TARGET_CPA", doel: 70, kosten: 3000, conversies: 50 }, { strategie: "TARGET_CPA", doel: 40, kosten: 10, conversies: 0 }]);
    const r = (await run(a)).rij(11);
    check("een doel dat niet te toetsen is: geen kaal 'en haalt haar doel'", r.score === "Goed" && !/biedt op conversies en haalt haar doel/.test(r.comments) && r.comments.includes("niet te toetsen"), `${r.score}: ${r.comments}`);
  }

  console.log("8. #47 met alleen gestopte PMax: 'Niet van toepassing', zoals #25 en #48");
  {
    const a: Account = {
      klant: "gads-9990005005", naam: "Tuinstoelen", acties: [AANKOOP],
      campagnes: [
        { naam: "Zoek | Stoelen", strategie: "MAXIMIZE_CONVERSION_VALUE", kosten: 3000, acties: { "1": [30, 9000] } },
        { naam: "PMax | Oud", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", status: "ENDED", kosten: 0, acties: {} },
      ],
      assetGroepen: [{ campaign_id: "PMax | Oud", campaign_name: "PMax | Oud", asset_group_id: "g1", asset_group_name: "Alles", cost: 500, conversions: 0 }],
    };
    const r = await run(a);
    check("#47 'Niet van toepassing'", r.rij(47).score === "Niet van toepassing", `${r.rij(47).score}: ${r.rij(47).comments}`);
    check("#25 en #48 ook", r.rij(25).score === "Niet van toepassing" && r.rij(48).score === "Niet van toepassing", `${r.rij(25).score} / ${r.rij(48).score}`);
  }

  console.log("9. Apparaten: ruis onder 2% van de kosten zonder ROAS");
  check("tv en overig staan niet met een ROAS in de lijst", !/tv US\$0/.test(l11) && !/overig US\$[0-9]+ \(ROAS/.test(l11) && /overige \((tv en overig|overig en tv)\) samen US\$100/.test(l11), l11);
  // Kosten heten kosten en waarde heet waarde (jury 17 december 2026, derde ronde).
  check("mobiel en desktop wel", /mobiel US\$9\.000 kosten, US\$[\d.]+ waarde \(ROAS/.test(l11) && /desktop US\$8\.900 kosten, US\$[\d.]+ waarde \(ROAS/.test(l11), l11);

  console.log("7. Assetdekking: een asset in twee groepen telt in elke groep (ook zonder groep-id, de dashboardkaart)");
  {
    const d = analyseerAssetdekking([
      { asset_group_name: "Groep A", asset_id: "x1", asset_type: "HEADLINE", month: NOV },
      { asset_group_name: "Groep B", asset_id: "x1", asset_type: "HEADLINE", month: NOV },
    ]);
    const kop = (g: string) => d.groepen.find((x) => x.groep === g)?.perType.find((t) => t.type === "HEADLINE")?.aantal ?? 0;
    check("beide groepen hebben de gedeelde kop", d.groepen.length === 2 && kop("Groep A") === 1 && kop("Groep B") === 1, JSON.stringify(d.groepen.map((g) => [g.groep, g.perType.find((t) => t.type === "HEADLINE")])));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
