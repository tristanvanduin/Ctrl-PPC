// De Second Opinion na het verbeterplan van 17 december 2026, punten 4, 5 en 6: PMax-assets alleen van actieve campagnes,
// per id (#25, #47, #48); het budgetoordeel op ROAS tegen het account en het eigen doel (#12); het bieden per campagne
// (#11, #28) en de apparaten op ROAS. Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__bieden_budget_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond op drie accounts: #25 en #48 "Onvoldoende" op de assets van campagnes die al gestopt waren, terwijl de
// actieve PMax feed-only waren, en #47 in hetzelfde rapport andere groepen telde; groepen met dezelfde naam werden er
// één; een ontbrekend logo (dat op campagneniveau staat) gaf "onder Google's minimum". #12 riep "bewezen verlies" bij
// een ROAS van ongeveer 3, raadde meer budget aan voor een campagne waarvan het budget net met 80% omlaag was, en liet
// de budgetbeperkte PMax met de hoogste ROAS weg. #11 keek alleen welke strategietypen er waren en gaf "Voldoende" bij
// twee derde van de kosten op handmatig bieden; #28 verwees naar #11; het apparaatoordeel keek naar de CPA.
//
// Elk blok speelt dat na op VERZONNEN accounts (verzonnen namen, id's en bedragen) en faalt op de code van vóór deze
// reparatie (5ae3399). Geen cijfers of namen van een echte klant.

import { FakeSupabase } from "../decision/__fake_supabase";
import { doelInNaam, runSecondOpinionAudit } from "./evaluator";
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

interface Campagne {
  naam: string;
  id: string;
  type: "SEARCH" | "SHOPPING" | "PERFORMANCE_MAX";
  strategie: string;
  doel?: number;
  /** "geen" (gelezen, geen doel) of "campagne" (gelezen, met doel). */
  doelBron?: string;
  budget: number;
  aanbevolen?: number;
  redenen?: string;
  systeem?: string;
  /** Kosten, conversies en waarde per maand (elke maand gelijk). */
  kosten: number;
  conversies: number;
  waarde: number;
  /** Vertoningsaandeel verloren door budget en door ranking in november. */
  budgetVerlies?: number;
  rankVerlies?: number;
}

interface Account {
  klant: string;
  naam: string;
  valuta: string;
  campagnes: Campagne[];
  /** Campagnes die niet meer bestaan (geen metadata), met cijfers in de tabellen. */
  gestopt?: Array<{ naam: string; id: string; kosten: number; conversies: number; waarde: number }>;
  assets?: Array<Record<string, unknown>>;
  assetGroepen?: Array<Record<string, unknown>>;
  apparaten?: Array<{ device: string; cost: number; conversions: number; conversions_value: number }>;
}

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: a.valuta }]);
  const alle = [...a.campagnes, ...(a.gestopt ?? [])];
  const som = (k: "kosten" | "conversies" | "waarde") => alle.reduce((s, c) => s + c[k], 0);
  sb.seed("ads_account_monthly", [...MAANDEN, DEC].map((month) => month === DEC
    ? { client_id: a.klant, month, cost: som("kosten") / 2, conversions: som("conversies") / 2, conversions_value: som("waarde") / 2 }
    : { client_id: a.klant, month, cost: som("kosten"), conversions: som("conversies"), conversions_value: som("waarde") }));
  sb.seed("ads_conversion_actions", [{ client_id: a.klant, conversion_action_id: "1", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", origin: "WEBSITE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true }]);
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => alle.map((c) => ({
    client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: c.conversies, conversions_value: c.waarde, all_conversions: c.conversies,
  }))));
  sb.seed("ads_campaign_metadata", a.campagnes.map((c) => ({
    client_id: a.klant, campaign_id: c.id, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie, bidding_strategy_target: c.doel ?? 0,
    bidding_target_bron: c.doelBron ?? (c.doel ? "campagne" : "geen"), bidding_strategy_system_status: c.systeem ?? "ENABLED",
    budget_amount: c.budget, budget_recommended: c.aanbevolen ?? null, budget_period: "DAILY",
    serving_status: "SERVING", primary_status: c.redenen ? "LIMITED" : "ELIGIBLE", primary_status_reasons: c.redenen ?? null,
    geo_target_positive: "PRESENCE", start_date_time: "2024-01-01 00:00:00", experiment_type: "BASE", updated_at: VERS,
  })));
  sb.seed("ads_campaign_monthly", MAANDEN.slice(12).flatMap((month) => alle.map((c) => ({
    client_id: a.klant, month, campaign_id: c.id, campaign_name: c.naam, campaign_type: "type" in c ? c.type : "PERFORMANCE_MAX", cost: c.kosten, conversions: c.conversies, conversions_value: c.waarde,
  }))));
  sb.seed("ads_campaign_impression_share", a.campagnes.map((c) => ({
    client_id: a.klant, month: NOV, campaign_name: c.naam, campaign_type: c.type, search_budget_lost_is: c.budgetVerlies ?? 0, search_rank_lost_is: c.rankVerlies ?? 0.1, daily_budget: c.budget,
  })));
  sb.seed("ads_pmax_asset_performance", (a.assets ?? []).map((r, i) => ({ id: i + 1, client_id: a.klant, month: DEC, performance_label: "PENDING", asset_group_status: "ENABLED", ...r })));
  sb.seed("ads_asset_group_performance_monthly", (a.assetGroepen ?? []).map((r) => ({ client_id: a.klant, month: NOV, asset_group_status: "ENABLED", impressions: 1000, ...r })));
  if (a.apparaten) sb.seed("ads_device_performance_monthly", a.apparaten.map((r) => ({ client_id: a.klant, month: NOV, level: "account", ...r })));
}

async function run(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

/** Een volledige set assets voor één groep (zonder logo: dat staat bij merkrichtlijnen op campagneniveau). */
function volledigeGroep(campaign_id: string, campaign_name: string, asset_group_id: string, asset_group_name: string, extra: Record<string, unknown> = {}) {
  const typen = ["HEADLINE", "HEADLINE", "HEADLINE", "LONG_HEADLINE", "DESCRIPTION", "DESCRIPTION", "MARKETING_IMAGE", "SQUARE_MARKETING_IMAGE", "YOUTUBE_VIDEO"];
  return typen.map((asset_type, i) => ({ campaign_id, campaign_name, asset_group_id, asset_group_name, asset_id: `${asset_group_id}-${i}`, asset_type, ...extra }));
}

// ── Account 1: "Tuinvuur", een webshop met feed-only PMax en doelen die niet bij de naam passen. ──
const VUURTAFELS = "Zoek | Vuurtafels - tROAS 3.4";
const BETON = "Zoek | Betonnen vuurschalen";
const VUUR_PMAX = "Vuur - PMax - Alleen feed - tROAS 6.2";
const NOORDKAAP = "Poolster - PMax - Alleen feed - tROAS 12";
const tuinvuur: Account = {
  klant: "gads-9990004001", naam: "Tuinvuur", valuta: "USD",
  campagnes: [
    // ROAS ongeveer 2,9 tegen een account van ongeveer 5,9; doel 4,8 (de naam zegt 3.4); budget verliest 75%.
    { naam: VUURTAFELS, id: "41", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 4.8, budget: 300, kosten: 6300, conversies: 15, waarde: 18000, budgetVerlies: 0.75, rankVerlies: 0.21 },
    // Geen doel, ROAS onder het account; het budget is nu 120 per dag tegen een besteding van ~500 per dag in november.
    { naam: BETON, id: "42", type: "SEARCH", strategie: "MAXIMIZE_CONVERSION_VALUE", doelBron: "geen", budget: 120, kosten: 15000, conversies: 54, waarde: 78000, budgetVerlies: 0.24, rankVerlies: 0.67 },
    { naam: VUUR_PMAX, id: "43", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 7.5, budget: 710, kosten: 18000, conversies: 72, waarde: 130000 },
    // Budgetbeperkt volgens Google (aanbevolen 32), ROAS 10 boven het eigen doel; het zoekdeel van PMax zei 0% verlies.
    { naam: NOORDKAAP, id: "44", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 6.5, budget: 20, aanbevolen: 32, redenen: "BUDGET_CONSTRAINED", kosten: 500, conversies: 3, waarde: 5000 },
  ],
  gestopt: [{ naam: "Lumen - PMax - Alleen feed", id: "49", kosten: 900, conversies: 5, waarde: 10800 }],
  // De inventaris: alleen assets van twee GESTOPTE PMax-campagnes, beide groepen heten "Alle producten" en missen koppen.
  assets: [
    ...["HEADLINE", "HEADLINE", "DESCRIPTION"].map((asset_type, i) => ({ campaign_id: "91", campaign_name: "PMax: Oud - Winkel A", asset_group_id: "g91", asset_group_name: "Alle producten", asset_id: `a91-${i}`, asset_type })),
    ...["HEADLINE", "DESCRIPTION", "DESCRIPTION"].map((asset_type, i) => ({ campaign_id: "92", campaign_name: "PMax: Oud - Winkel B", asset_group_id: "g92", asset_group_name: "Alle producten", asset_id: `a92-${i}`, asset_type })),
  ],
  assetGroepen: [
    { campaign_id: "43", campaign_name: VUUR_PMAX, asset_group_id: "g43", asset_group_name: "Vuur", cost: 18000, conversions: 72 },
    { campaign_id: "44", campaign_name: NOORDKAAP, asset_group_id: "g44", asset_group_name: "Poolster", cost: 500, conversions: 3 },
    { campaign_id: "49", campaign_name: "Lumen - PMax - Alleen feed", asset_group_id: "g49", asset_group_name: "Lumen", cost: 900, conversions: 5 },
  ],
};

// ── Account 2: "Kookwinkel", twee actieve PMax met doelen, drie groepen waarvan twee "Asset Group 1" heten. ──
const BIDONS = "Pannen PMax 2";
const VERKOOP = "Verkoop PMax";
const kookwinkel: Account = {
  klant: "gads-9990004002", naam: "Kookwinkel", valuta: "AUD",
  campagnes: [
    { naam: BIDONS, id: "51", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 3.4, budget: 50, aanbevolen: 100, redenen: "BUDGET_CONSTRAINED", kosten: 1500, conversies: 360, waarde: 7200, budgetVerlies: 0.68, rankVerlies: 0.28 },
    { naam: VERKOOP, id: "52", type: "PERFORMANCE_MAX", strategie: "MAXIMIZE_CONVERSION_VALUE", doel: 5.6, budget: 50, aanbevolen: 100, redenen: "BUDGET_CONSTRAINED", kosten: 1490, conversies: 457, waarde: 8800, budgetVerlies: 0.35, rankVerlies: 0.57 },
  ],
  gestopt: [{ naam: "Koffie PMax", id: "59", kosten: 16, conversies: 7, waarde: 290 }],
  assets: [
    ...volledigeGroep("51", BIDONS, "g511", "Asset Group 1"),
    ...volledigeGroep("52", VERKOOP, "g521", "Asset Group 1"),
    ...volledigeGroep("52", VERKOOP, "g522", "Koken"),
    // Een gepauzeerde groep in een actieve campagne, en een groep in een gestopte campagne: allebei met een tekort.
    ...["HEADLINE"].map((asset_type, i) => ({ campaign_id: "52", campaign_name: VERKOOP, asset_group_id: "g523", asset_group_name: "Vaderdag", asset_group_status: "PAUSED", asset_id: `p-${i}`, asset_type })),
    ...["HEADLINE"].map((asset_type, i) => ({ campaign_id: "59", campaign_name: "Koffie PMax", asset_group_id: "g591", asset_group_name: "Asset Group 1", asset_id: `k-${i}`, asset_type })),
  ],
  assetGroepen: [
    { campaign_id: "51", campaign_name: BIDONS, asset_group_id: "g511", asset_group_name: "Asset Group 1", cost: 1500, conversions: 360 },
    { campaign_id: "52", campaign_name: VERKOOP, asset_group_id: "g521", asset_group_name: "Asset Group 1", cost: 1180, conversions: 332 },
    { campaign_id: "52", campaign_name: VERKOOP, asset_group_id: "g522", asset_group_name: "Koken", cost: 310, conversions: 125 },
    { campaign_id: "59", campaign_name: "Koffie PMax", asset_group_id: "g591", asset_group_name: "Schorten", cost: 16, conversions: 7 },
  ],
};

// ── Account 3: "Fauteuilhal", een webshop die vooral handmatig en op klikken biedt. ──
const STIJL = "Zoek | Stijl BOF";
const MERK_TOF = "Zoek | Merk TOF";
const OMNI_TOF = "Zoek | Algemeen TOF";
const SHOP = "Shopping | Merk N - VS";
const OMNI_BOF = "Zoek | Algemeen BOF";
const fauteuilhal: Account = {
  klant: "gads-9990004003", naam: "Fauteuilhal", valuta: "USD",
  campagnes: [
    { naam: STIJL, id: "61", type: "SEARCH", strategie: "MAXIMIZE_CONVERSIONS", doelBron: "geen", budget: 40, kosten: 1000, conversies: 3, waarde: 1300, budgetVerlies: 0.84, rankVerlies: 0.04 },
    { naam: MERK_TOF, id: "62", type: "SEARCH", strategie: "MANUAL_CPC", budget: 260, aanbevolen: 400, kosten: 7400, conversies: 12, waarde: 12300, budgetVerlies: 0.83, rankVerlies: 0.03 },
    { naam: OMNI_TOF, id: "63", type: "SEARCH", strategie: "MANUAL_CPC", budget: 285, kosten: 4700, conversies: 8, waarde: 15000 },
    { naam: SHOP, id: "64", type: "SHOPPING", strategie: "TARGET_SPEND", systeem: "LIMITED_BY_CPC_BID_CEILING", budget: 233, kosten: 3000, conversies: 9, waarde: 5000 },
    { naam: OMNI_BOF, id: "65", type: "SEARCH", strategie: "TARGET_CPA", doel: 160, budget: 100, kosten: 2400, conversies: 16, waarde: 12000 },
  ],
  apparaten: [
    { device: "MOBILE", cost: 11000, conversions: 29, conversions_value: 16500 },
    { device: "DESKTOP", cost: 6500, conversions: 16, conversions_value: 17550 },
    { device: "TABLET", cost: 800, conversions: 3, conversions_value: 6000 },
  ],
};

async function main() {
  console.log("1. Assetdekking per groep-id, met een type dat niet gelezen wordt");
  const d = analyseerAssetdekking([
    ...volledigeGroep("1", "A", "x1", "Asset Group 1"),
    ...volledigeGroep("2", "B", "x2", "Asset Group 1"),
  ], undefined, { nietGelezenAlsAfwezig: ["LOGO"] });
  check("twee groepen met dezelfde naam blijven twee groepen", d.groepen.length === 2, JSON.stringify(d.groepen.map((g) => g.groep)));
  check("en krijgen hun campagne erbij in de naam", d.groepen.some((g) => g.groep === "Asset Group 1 (A)") && d.groepen.some((g) => g.groep === "Asset Group 1 (B)"), JSON.stringify(d.groepen.map((g) => g.groep)));
  check("een ontbrekend logo is geen tekort maar 'niet gelezen'", d.groepen.every((g) => g.tekorten.length === 0 && g.nietGelezen.includes("LOGO")), JSON.stringify(d.groepen.map((g) => [g.tekorten, g.nietGelezen])));
  const zonderOptie = analyseerAssetdekking(volledigeGroep("1", "A", "x1", "Asset Group 1"));
  check("zonder de optie blijft een ontbrekend logo een tekort (de dashboardkaart verandert niet)", zonderOptie.groepen[0].tekorten.includes("LOGO"), JSON.stringify(zonderOptie.groepen[0].tekorten));

  console.log("2. #25, #47, #48: alleen actieve PMax-campagnes en groepen");
  const t = await run(tuinvuur);
  check("Tuinvuur #25: feed-only actieve PMax naast een gestopte met assets is 'Niet van toepassing: alleen feed'", t.rij(25).score === "Niet van toepassing" && t.rij(25).comments.includes("alleen feed") && !t.rij(25).comments.includes("onder Google's minimum"), `${t.rij(25).score}: ${t.rij(25).comments}`);
  check("Tuinvuur #48 ook 'Niet van toepassing'", t.rij(48).score === "Niet van toepassing" && t.rij(48).comments.includes("alleen feed"), `${t.rij(48).score}: ${t.rij(48).comments}`);
  check("Tuinvuur #47 telt alleen de groepen van de actieve campagnes", t.rij(47).comments.includes("Alle 2 assetgroep(en) van de actieve PMax-campagnes") && t.rij(47).comments.includes("niet meegeteld"), t.rij(47).comments);
  const b = await run(kookwinkel);
  const r25 = b.rij(25).comments, r47 = b.rij(47).comments, r48 = b.rij(48).comments;
  check("Kookwinkel #25 noemt 3 groepen (de actieve), niet 'onder Google's minimum' door een logo", r25.startsWith("3 assetgroep(en) in de 2 actieve PMax-campagne(s)") && r25.includes("0 onder Google's minimum") && b.rij(25).score === "Goed", `${b.rij(25).score}: ${r25}`);
  check("Kookwinkel #25 zegt dat logo en bedrijfsnaam niet beoordeeld zijn", r25.includes("Logo en bedrijfsnaam niet beoordeeld"), r25);
  check("Kookwinkel #47 noemt dezelfde 3 groepen", r47.includes("Alle 3 assetgroep(en)"), r47);
  check("Kookwinkel #48 noemt dezelfde 3 groepen", r48.includes("over 3 groep(en) in de 2 actieve PMax-campagne(s)"), r48);

  console.log("3. #12: ROAS tegen het account en het eigen doel, budget al verlaagd, budgetbeperkte PMax");
  const t12 = t.rij(12).comments;
  check("Tuinvuur #12: geen 'bewezen verlies' bij een ROAS van ongeveer 3", !t12.includes("bewezen verlies"), t12);
  check("Tuinvuur #12: de campagne ver onder het account heet 'onder het accountrendement'", /onder het accountrendement[^:]*\): [^.]*Vuurtafels/.test(t12), t12);
  check("Tuinvuur #12: de campagne met het verlaagde budget krijgt geen meer-budget-advies", !/Rendabel genoeg voor meer budget: [^.]*Betonnen/.test(t12) && t12.includes(`Budget al verlaagd, geen advies om te verhogen: ${BETON} (nu US$120 per dag`), t12);
  check("Tuinvuur #12: de budgetbeperkte PMax staat erin met het aanbevolen budget", t12.includes(`${NOORDKAAP} (Google meldt nu budgetbeperking; in november 2026 0% verlies door budget`) && t12.includes("budget nu US$20 per dag, aanbevolen US$32"), t12);
  check("Tuinvuur #12: en wordt niet 'nog niet te beoordelen' genoemd maar stapsgewijs richting het aanbevolen budget", /stapsgewijs richting het aanbevolen budget[^:]*: [^.]*Poolster/.test(t12), t12);
  check("Tuinvuur #12: de campagne onder haar doel krijgt het doel als oorzaak, niet meer budget", t12.includes("haalt zijn doel-ROAS (480%) niet"), t12);
  const b12 = b.rij(12).comments;
  check("Kookwinkel #12: boven het eigen doel en budget weegt zwaarder: kandidaat", /Rendabel genoeg voor meer budget: Pannen PMax 2[.,]/.test(b12), b12);
  // Sinds de derde ronde van 17 december 2026 met de hendel erbij: een doel-ROAS die gehaald wordt bij 57% verlies op ranking.
  // Sinds de review van 17 december 2026: een PMax waarvan Google nu budgetbeperking meldt (en de benutting onbekend is),
  // krijgt GEEN "verlaag het doel": het verlies op ranking dekt alleen het zoekdeel, en met het budget als rem geeft een
  // lager doel hetzelfde budget uit tegen een lagere ROAS.
  //
  // Bijgesteld na de jury van 18 december 2026 (punt 2: de PMax die haar budget opmaakte "krijgt geen 'verlaag het doel' maar
  // 'eerst budget'")
  // en de review die de 95%-regel werkend maakte: Verkoop PMax maakte in november 99% van haar budget op en Google meldt
  // budgetbeperking. Dan is het budget de rem, niet ranking: geen "verlaag het doel" (dat blijft, zoals in de vorige ronde) en
  // geen "De rem is ranking, meer budget helpt weinig". Het tegenvoorbeeld van de vorige ronde staat eronder: dezelfde
  // campagne met 80% opgemaakt houdt "De rem is ranking" en krijgt geen meer budget.
  check("Kookwinkel #12: budget op (99%) met budgetbeperking: geen 'verlaag het doel' en geen 'De rem is ranking'", !b12.includes("de doel-ROAS van nu (560%) remt") && !/De rem is ranking[^.]*Verkoop PMax/.test(b12), b12);
  const k80 = await run({ ...kookwinkel, campagnes: kookwinkel.campagnes.map((c) => (c.naam === VERKOOP ? { ...c, kosten: Math.round(c.kosten * 0.8), waarde: Math.round(c.waarde * 0.8) } : c)) });
  const k80t = k80.rij(12).comments;
  check("Kookwinkel #12: met 80% opgemaakt weegt ranking zwaarder dan budget: geen meer budget", k80t.includes(`De rem is ranking of het eigen doel, niet het budget; meer budget helpt daar weinig: ${VERKOOP} (budget 35%, ranking 57%)`) && !k80t.includes("de doel-ROAS van nu (560%) remt") && !/Rendabel genoeg voor meer budget: [^.]*Verkoop PMax/.test(k80t), k80t);
  const l = await run(fauteuilhal);
  const l12 = l.rij(12).comments;
  check("Fauteuilhal #12: handmatige CPC onder het account: 'verlaag eerst de max. CPC'", l12.includes(`${MERK_TOF}: verlaag eerst de max. CPC`), l12);
  check("Fauteuilhal #12: Conversies maximaliseren zonder doel onder het account: eerst een doel-CPA", l12.includes(`${STIJL}: stel eerst een doel-CPA in`), l12);

  console.log("4. #11 en #28: bieden per campagne, doel tegen gehaald, apparaten op ROAS");
  const l11 = l.rij(11);
  check("Fauteuilhal #11 is Onvoldoende bij meer dan de helft van de kosten op handmatig of klikken", l11.score === "Onvoldoende" && l11.comments.includes("82% van de kosten staat op handmatig bieden of Klikken maximaliseren"), `${l11.score}: ${l11.comments}`);
  check("Fauteuilhal #11 geeft een advies per campagne", l11.comments.includes(`'${MERK_TOF}' (handmatige CPC`) && l11.comments.includes("Conversiewaarde maximaliseren"), l11.comments);
  check("Fauteuilhal #11 noemt mobiel tegen desktop op ROAS", l11.comments.includes("Mobiel haalt een ROAS van 1,50× tegen desktop 2,70×") && !l11.comments.includes("(CPA "), l11.comments);
  check("Fauteuilhal #11 noemt de doel-CPA tegen gehaald", l11.comments.includes(`'${OMNI_BOF}': doel-CPA US$160, gehaald US$150`), l11.comments);
  const l28 = l.rij(28);
  check("Fauteuilhal #28 geeft zelf het Shopping-oordeel en noemt de campagne met het CPC-plafond", l28.score === "Onvoldoende" && l28.comments.includes(`'${SHOP}' (Klikken maximaliseren, beperkt door het CPC-plafond`) && !l28.comments.includes("beoordeelt #11"), `${l28.score}: ${l28.comments}`);
  const t11 = t.rij(11);
  check("Tuinvuur #11 noemt de drie namen met een ander getal dan het ingestelde doel", [VUURTAFELS, VUUR_PMAX, NOORDKAAP].every((n) => t11.comments.includes(`'${n}' (naam`)) && t11.comments.includes("(naam 340%, ingesteld 480%)"), t11.comments);
  check("Tuinvuur #11 noemt de campagne op Conversiewaarde maximaliseren zonder doel", t11.comments.includes(`Conversiewaarde maximaliseren zonder doel-ROAS op '${BETON}'`), t11.comments);
  check("Tuinvuur #11 is niet Goed", t11.score !== "Goed", `${t11.score}: ${t11.comments}`);
  const b11 = b.rij(11).comments;
  check("Kookwinkel #11 noemt de doel-ROAS 560% en 340%", b11.includes("doel-ROAS 560%") && b11.includes("doel-ROAS 340%"), b11);

  console.log("5. doelInNaam: alleen een getal achter tROAS of tCPA");
  check("'tROAS 4.2' is 4,2", doelInNaam("Zoek - tROAS 4.2", "roas") === 4.2);
  check("'tROAS 400%' is 4", doelInNaam("Zoek tROAS 400%", "roas") === 4);
  check("een jaartal of datum is geen doel", doelInNaam("Sales_P_Max_18_Nov_2025", "roas") === null && doelInNaam("Brand 2025", "cpa") === null);
  check("'tCPA 45' is 45", doelInNaam("Leads | tCPA 45", "cpa") === 45);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
