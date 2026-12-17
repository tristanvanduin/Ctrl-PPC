// De Second Opinion na de jury van 11 december 2026 (5/10 op een Amerikaans meubelaccount dat vooral
// telefonisch verkoopt). Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__jury_1211_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury gaf een geprioriteerde lijst van acht verbeterpunten. Elk blok hieronder speelt er een na op
// VERZONNEN data in de vorm van dat account (een dealer, "Zitwerk.com", die de fabrikantmerken Alfa, Bravo
// en Delta verkoopt): chats en belletjes als conversie, een offline import van telefonische verkopen die
// alleen in juli t/m oktober telt, een GA4-belactie die in februari stopt, 1.092 zoekwoordrijen, Demand Gen
// met productrijen, een remarketingcampagne zonder conversies, en primary_status_reasons. Elk blok faalt op
// de code van vóór deze reparatie; het citaat uit het juryrapport staat erbij.

import { FakeSupabase } from "../decision/__fake_supabase";
import { runSecondOpinionAudit } from "./evaluator";
import { computeExecutiveSummary, topActies, type AuditRowResult } from "./types";
import { perActieAnalyse, soortVanCategorie, accountSoort, mixVan, type ActieInfo, type ActieMaandRij } from "./conversiemix";
import { soortZoekterm, merkWoorden } from "./zoektermen";
import { renderSecondOpinionPdf } from "./pdf-renderer";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

let fetches = 0;
global.fetch = (async () => { fetches++; throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const KLANT = "gads-9990005678";
const VANDAAG = "2026-12-11";

/** "2024-12-01" t/m "2026-11-01". */
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});

const SHOP = "Shopping | Bravo | Feb 2020";
const SHOP2 = "Shopping | Bravo | Catch non-brand | Oct 2026";
const BRAVO = "CP - Bravo [BOF Exact Match] Style Names 2025";
const ALFA = "CP - Alfa Editions [TOF Exact Match] Top Locations 2025";
const DELTA = "CP - Delta [BOF Exact Match] Style Names 2025";
const ECHO = "CP - Echo [TOF] 2025";
const FOX = "CP - Foxtrot [TOF] 2025";
const GOLF = "CP - Golf [TOF] 2025";
const REMARKETING = "Remarketing #2";
const ZOEK = [BRAVO, ALFA, DELTA, ECHO, FOX, GOLF];

// De conversieacties zoals ads_conversion_actions ze heeft.
const ACTIES = [
  { conversion_action_id: "1", name: "Chat Lead", category: "CONTACT", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", origin: "WEBSITE", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "2", name: "Belactie", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "AD_CALL", origin: "CALL_FROM_ADS", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "3", name: "Telefonische verkoop", category: "PURCHASE", status: "ENABLED", type: "UPLOAD_CLICKS", origin: "WEBSITE", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "4", name: "Aankoop GA4", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", origin: "WEBSITE", primary_for_goal: true, include_in_conversions_metric: true },
  { conversion_action_id: "5", name: "Bel GA4", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", origin: "WEBSITE", primary_for_goal: false, include_in_conversions_metric: false },
  { conversion_action_id: "6", name: "Lokaal - routebeschrijving", category: "GET_DIRECTIONS", status: "ENABLED", type: "GOOGLE_HOSTED", origin: "GOOGLE_HOSTED", primary_for_goal: true, include_in_conversions_metric: false },
  { conversion_action_id: "7", name: "Oude aankoop", category: "PURCHASE", status: "REMOVED", type: "WEBPAGE", origin: "WEBSITE", primary_for_goal: false, include_in_conversions_metric: false },
];

/** Per maand: [actie-id, campagne, conversies, waarde]. */
function actieRijen(maand: string): Array<[string, string, number, number]> {
  const rijen: Array<[string, string, number, number]> = [
    ["1", DELTA, 30, 600], ["1", SHOP, 10, 200],
    ["2", DELTA, 29.5, 0], ["2", SHOP, 5.5, 0],
    ["4", DELTA, 0.6, 3000], ["4", SHOP, 0.4, 2000],
  ];
  // De GA4-belactie telde tot en met januari 2026 en stopt dan (een rij met 0 blijft staan, zoals de sync doet).
  rijen.push(["5", DELTA, maand <= "2026-01-01" ? 35 : 0, 0]);
  // De offline import van telefonische verkopen: alleen juli t/m oktober 2026, november leeg.
  if (maand >= "2026-07-01" && maand <= "2026-10-01") rijen.push(["3", DELTA, 8, 60000]);
  return rijen;
}

function zaai(sb: FakeSupabase, o: { metActies?: boolean } = {}) {
  sb.seed("accounts", [{ client_id: KLANT, name: "Zitwerk.com", source: "google-ads", external_id: "9990005678", agency_id: null, currency: "USD" }]);
  sb.seed("ads_account_monthly", [...MAANDEN, "2026-12-01"].map((month) => {
    const r = month === "2026-12-01" ? [] : actieRijen(month);
    return { client_id: KLANT, month, cost: month === "2026-12-01" ? 6000 : month <= "2026-02-01" ? 27000 : 28758, conversions: r.reduce((s, x) => s + x[2], 0), conversions_value: r.reduce((s, x) => s + x[3], 0) };
  }));
  if (o.metActies !== false) {
    sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: KLANT, ...a })));
    sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((month) => actieRijen(month).map(([id, campaign_name, conversions, conversions_value]) => ({
      client_id: KLANT, month, campaign_id: campaign_name, campaign_name, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions, conversions_value,
    }))));
  }
  const camp = (campaign_name: string, campaign_type: string, bidding_strategy: string, extra: Record<string, unknown> = {}) => ({
    client_id: KLANT, campaign_id: campaign_name, campaign_name, campaign_type, bidding_strategy, bidding_strategy_target: 0, budget_amount: 65, serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, ...extra,
  });
  sb.seed("ads_campaign_metadata", [
    camp(SHOP, "SHOPPING", "MANUAL_CPC", { primary_status: "LIMITED", primary_status_reasons: "BUDGET_CONSTRAINED", shopping_merchant_id: "123456789", shopping_priority: 0 }),
    camp(SHOP2, "SHOPPING", "MANUAL_CPC", { shopping_merchant_id: "123456789", shopping_priority: 2 }),
    camp(BRAVO, "SEARCH", "TARGET_CPA", { bidding_strategy_target: 175, primary_status: "LIMITED", primary_status_reasons: "UNKNOWN,HAS_ADS_DISAPPROVED" }),
    camp(ALFA, "SEARCH", "MANUAL_CPC", { primary_status: "LIMITED", primary_status_reasons: "BUDGET_CONSTRAINED" }),
    camp(DELTA, "SEARCH", "MAXIMIZE_CONVERSIONS"),
    camp(ECHO, "SEARCH", "MANUAL_CPC"),
    camp(FOX, "SEARCH", "MANUAL_CPC"),
    camp(GOLF, "SEARCH", "MANUAL_CPC"),
    camp(REMARKETING, "DEMAND_GEN", "MAXIMIZE_CONVERSIONS", { shopping_merchant_id: "123456789" }),
  ]);
  const nov = "2026-11-01";
  // Vertoningsaandeel: zes Search-campagnes verliezen door budget, de zwaarste (Delta, 84%) staat NIET bovenaan in de tabel.
  sb.seed("ads_campaign_impression_share", [
    [ALFA, 0.40], [BRAVO, 0.31], [ECHO, 0.25], [DELTA, 0.839], [FOX, 0.22], [GOLF, 0.21],
  ].map(([campaign_name, search_budget_lost_is]) => ({ client_id: KLANT, month: nov, campaign_name, search_budget_lost_is, search_rank_lost_is: 0.1, daily_budget: 65 })));
  // Campagnecijfers november: elke budgetbeperkte campagne met een CPA rond 660 (account ~357) en een ROAS rond 0,14.
  sb.seed("ads_campaign_monthly", [
    ...ZOEK.map((campaign_name) => ({ client_id: KLANT, month: nov, campaign_name, campaign_type: "SEARCH", cost: 3300, conversions: 5, conversions_value: 450 })),
    { client_id: KLANT, month: nov, campaign_name: SHOP, campaign_type: "SHOPPING", cost: 2800, conversions: 15.9, conversions_value: 2200 },
    { client_id: KLANT, month: nov, campaign_name: REMARKETING, campaign_type: "DEMAND_GEN", cost: 608, conversions: 0, conversions_value: 0 },
  ]);
  // 1.092 zoekwoordrijen: PostgREST geeft er per aanvraag hooguit 1.000 (de nep kapt hieronder net zo af).
  sb.seed("ads_keyword_performance_monthly", Array.from({ length: 1092 }, (_, i) => ({
    id: i + 1, client_id: KLANT, month: nov, keyword_text: `zoekwoord ${i}`, match_type: i % 3 === 0 ? "PHRASE" : "EXACT", campaign_name: ZOEK[i % ZOEK.length], ad_group_name: `ag${i % 40}`, impressions: 100, clicks: 5, cost: 10, conversions: 0, quality_score: 8,
  })));
  // Producten: 300 Shopping-rijen over 250 producten (50 staan in beide Shopping-campagnes), en 80 Demand Gen-rijen.
  sb.seed("ads_product_performance_monthly", [
    ...Array.from({ length: 250 }, (_, i) => ({ id: i + 1, client_id: KLANT, month: nov, campaign_name: SHOP, campaign_type: "SHOPPING", product_id: `p${i}`, product_title: `Bank ${i}`, cost: 10, conversions: i < 20 ? 1 : 0, roas: 0 })),
    ...Array.from({ length: 50 }, (_, i) => ({ id: 1000 + i, client_id: KLANT, month: nov, campaign_name: SHOP2, campaign_type: "SHOPPING", product_id: `p${i}`, product_title: `Bank ${i}`, cost: 5, conversions: 0, roas: 0 })),
    ...Array.from({ length: 80 }, (_, i) => ({ id: 2000 + i, client_id: KLANT, month: nov, campaign_name: REMARKETING, campaign_type: "DEMAND_GEN", product_id: `dg${i}`, product_title: `DG ${i}`, cost: 3, conversions: 0, roas: 0 })),
  ]);
  // Zoektermen: de fabrikanttermen (bravo, alfa, delta) zonder conversie zijn het grootste deel van de Search-kosten.
  sb.seed("ads_search_terms_monthly", [
    { search_term: "bravo sofa", campaign_name: BRAVO, clicks: 400, cost: 4200, conversions: 0 },
    { search_term: "alfa leather sectional", campaign_name: ALFA, clicks: 300, cost: 3100, conversions: 0 },
    { search_term: "delta recliner", campaign_name: DELTA, clicks: 250, cost: 2500, conversions: 6 },
    { search_term: "zitwerk reviews", campaign_name: ECHO, clicks: 20, cost: 150, conversions: 0 },
    { search_term: "leather couch", campaign_name: FOX, clicks: 40, cost: 300, conversions: 2 },
    { search_term: "slofa sofa", campaign_name: GOLF, clicks: 12, cost: 104, conversions: 0 },
  ].map((t, i) => ({ id: i + 1, client_id: KLANT, month: nov, conversions_value: 0, ...t })));
  sb.seed("ads_network_performance_monthly", [{ client_id: KLANT, month: nov, network_type: "CONTENT", campaign_name: REMARKETING, impressions: 90000, clicks: 400, cost: 608, conversions: 0 }]);
  sb.seed("ads_geo_performance_monthly", [{ client_id: KLANT, month: nov, country_code: "US", cost: 28758 }]);
  const actieveZoekEnShopping = [SHOP, SHOP2, ...ZOEK];
  sb.seed("ads_negative_keywords", actieveZoekEnShopping.map((campaign_name) => ({ client_id: KLANT, level: "shared_set", campaign_name, list_name: "Algemeen", keyword_text: "free", match_type: "PHRASE" })));
}

/** PostgREST geeft hooguit 1.000 rijen per aanvraag: de nep doet dat ook. */
function kapAfOp1000(sb: FakeSupabase) {
  const origFrom = sb.from.bind(sb);
  (sb as unknown as { from: (t: string) => unknown }).from = (t: string) => {
    const b = origFrom(t) as unknown as { then: (ok: (u: { data: unknown[] | null; error: unknown }) => unknown, nee?: (e: unknown) => unknown) => unknown };
    const echt = b.then.bind(b);
    b.then = (ok, nee) => echt((u) => ok({ ...u, data: Array.isArray(u.data) ? u.data.slice(0, 1000) : u.data }), nee);
    return b;
  };
}

async function run(o: { metActies?: boolean } = {}) {
  const sb = new FakeSupabase();
  zaai(sb, o);
  kapAfOp1000(sb);
  // Geen koppeling: alles komt uit de database.
  const result = await runSecondOpinionAudit(sb as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij };
}

async function main() {
  const { result, rij } = await run();
  const ctx = result.context!;

  console.log("1. Conversieacties en Shopping-prioriteit uit de database, ook zonder koppeling");
  // Jury: "hij wordt alleen aangeroepen binnen if (gekoppeld) (evaluator.ts:397)"; "#31 ... zonder koppeling niet_opgehaald".
  const bron = (s: string) => ctx.bronnen.find((b) => b.sleutel === s);
  check("geen koppeling + wel rijen: conversieacties 'geladen'", bron("conversieacties")?.status === "geladen", JSON.stringify(bron("conversieacties")));
  check("geen koppeling + wel rijen: Shopping-prioriteit 'geladen'", bron("shoppingPrioriteit")?.status === "geladen", JSON.stringify(bron("shoppingPrioriteit")));
  check("het bronlabel zegt niet meer '(live)' bij de Shopping-prioriteit", !(bron("shoppingPrioriteit")?.label ?? "").includes("live"), bron("shoppingPrioriteit")?.label);
  for (const id of [9, 10, 31]) check(`#${id} is beoordeeld, niet 'Niet beoordeeld'`, rij(id).score !== "Niet beoordeeld" && !rij(id).bronFout, `${rij(id).score}: ${rij(id).comments}`);
  check("#31 ziet de gedifferentieerde prioriteiten (0 en 2)", rij(31).score === "Goed" && rij(31).comments.includes("prioriteit 2"), rij(31).comments);
  check("geen enkele Google-aanroep", fetches === 0, String(fetches));

  console.log("2. Conversies per soort: een lead is geen verkoop");
  // Jury: "#27 noemt '15,9 Shopping-conversies'; dat zijn vooral chats en calls"; "isEcommerce en pmaxVoorwaarden tellen alle conversies".
  check("soortVanCategorie: PURCHASE aankoop, CONTACT lead, PAGE_VIEW micro", soortVanCategorie("PURCHASE") === "aankoop" && soortVanCategorie("CONTACT") === "lead" && soortVanCategorie("PHONE_CALL_LEAD") === "lead" && soortVanCategorie("PAGE_VIEW") === "micro");
  check("#9 splitst de kolom in aankoop en lead/call", /aankoop: (Aankoop GA4, Telefonische verkoop|Telefonische verkoop, Aankoop GA4);/.test(rij(9).comments) && /lead\/call: (Belactie, Chat Lead|Chat Lead, Belactie)\./.test(rij(9).comments), rij(9).comments);
  check("#9: verkoopt, maar de kolom telt vooral leads: Voldoende met de reden", rij(9).score === "Voldoende" && rij(9).comments.includes("vooral leads en calls"), `${rij(9).score}: ${rij(9).comments}`);
  check("#27 splitst de Shopping-conversies (0,4 aankoop, 15,5 lead/call)", rij(27).comments.includes("0,4 aankoop") && rij(27).comments.includes("15,5 lead/call"), rij(27).comments);
  check("#27 zegt dat PMax op chats en belletjes zou sturen", rij(27).comments.includes("chats en belletjes"), rij(27).comments);
  check("#16 waarschuwt dat het doel op leads stuurt", rij(16).comments.includes("stuurt dan op die acties, niet op verkopen"), rij(16).comments);
  check("#16 is niet 'Goed' bij een doel op leads in een account dat verkoopt", rij(16).score !== "Goed", rij(16).score);
  // Een account dat alleen leads telt, is geen ROAS-geval.
  const leadActies: ActieInfo[] = [{ id: "1", name: "Formulier", category: "SUBMIT_LEAD_FORM", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true, includeInConversionsMetric: true }];
  const leadRijen: ActieMaandRij[] = [{ month: "2026-11-01", campaign_name: "x", conversion_action_id: "1", conversion_action_name: "Formulier", conversions: 50, conversions_value: 0 }];
  check("accountSoort: alleen leads is 'lead'", accountSoort(mixVan(leadRijen, leadActies)) === "lead");

  console.log("3. De meetcontrole per conversieactie: meetbreuken met naam en maand");
  // Jury: "De offline import (Phone Sale) begint in juli en is leeg in november. Phone Call GA4 stopt in februari.
  // Gevolg: '+111% CPA' en 'vorig jaar 0,28x' vergelijken appels met peren."
  const m = rij(50);
  check("#50 noemt de import met naam, begin en lege maand", m.comments.includes("'Telefonische verkoop' (offline import, aankoop) telt pas vanaf juli 2026 en is leeg in november 2026"), m.comments);
  check("#50 noemt de GA4-belactie die stopt in februari", m.comments.includes("'Bel GA4'") && m.comments.includes("telt niets meer sinds februari 2026"), m.comments);
  check("#50 beantwoordt 'welke actie levert de waarde' in plaats van het te vragen", !m.comments.includes("controleer welke conversieactie de waarde levert") && /\d+% van de waarde komt van 'Telefonische verkoop'/.test(m.comments), m.comments);
  check("#50: de CPA-trend alleen over dezelfde acties", !/De CPA steeg/.test(m.comments) || m.comments.includes("over dezelfde acties (zonder"), m.comments);
  check("de kopregel vergelijkt vorig jaar niet over een meetbreuk", (ctx.kopregel ?? "").includes("niet vergelijkbaar, meetbreuk") && (ctx.kopregel ?? "").includes("'Telefonische verkoop'"), String(ctx.kopregel));
  check("#10: werkt niet naar behoren, met de import", rij(10).score === "Onvoldoende" && rij(10).comments.includes("Werkt niet naar behoren") && rij(10).comments.includes("Telefonische verkoop"), `${rij(10).score}: ${rij(10).comments}`);
  // De regels zelf: een stabiele actie en een kleine, wisselende actie zijn geen breuk.
  const stabiel = perActieAnalyse(MAANDEN.map((month) => ({ month, campaign_name: "x", conversion_action_id: "1", conversion_action_name: "Chat", conversions: 40, conversions_value: 0 })), [], "2026-11-01");
  check("een stabiele actie: geen meetbreuk", stabiel !== null && stabiel.breuken.length === 0, JSON.stringify(stabiel?.breuken));
  const sporadisch = perActieAnalyse([
    ...MAANDEN.map((month) => ({ month, campaign_name: "x", conversion_action_id: "1", conversion_action_name: "Chat", conversions: 100, conversions_value: 0 })),
    { month: "2026-03-01", campaign_name: "x", conversion_action_id: "2", conversion_action_name: "Klein", conversions: 1, conversions_value: 0 },
  ], [], "2026-11-01");
  check("een kleine actie (1 conversie, <5%) is geen meetbreuk", sporadisch !== null && sporadisch.breuken.length === 0, JSON.stringify(sporadisch?.breuken));
  const zonderActies = await run({ metActies: false });
  check("zonder cijfers per actie: de oude meetcontrole, zonder actienamen", zonderActies.rij(50).score !== "Niet beoordeeld" && !zonderActies.rij(50).comments.includes("Meetbreuk"), zonderActies.rij(50).comments);

  console.log("4. #12: gesorteerd, met percentages, '+N meer', en geen meer-budget-advies bij verlies");
  // Jury: "De tekst zegt '4 campagne(s)' en noemt er 3. De zwaarste ontbreekt ... 83,9% budgetverlies";
  // "duwt naar meer budget bij campagnes met een CPA van ~$660 en een ROAS rond 0,14".
  const r12 = rij(12).comments;
  check("#12 begint met de zwaarste (84%)", r12.indexOf(`${DELTA} (84% verlies door budget`) > 0 && r12.indexOf(DELTA) < r12.indexOf(ALFA), r12);
  check("#12 noemt '+1 meer' bij zes campagnes", r12.includes("(+1 meer)"), r12);
  check("#12 noemt de CPA van de campagne", r12.includes("CPA US$660"), r12);
  // Review 11 december (I1): in een gemengd account (de waarde is vooral chats) en met een lege import in de
  // venstermaand zegt de ROAS van een campagne niets; en een CPA van 1,7x de account-CPA bij 5 conversies is geen bewijs.
  check("#12 noemt geen ROAS per campagne in een gemengd account met een lege import", !/ROAS 0,14/.test(r12) && r12.includes("ROAS per campagne telt hier niet mee"), r12);
  check("#12: CPA boven de lat zonder bewijs: geen meer-budget-advies, geen 'verlies', geen bedrag", rij(12).score === "Voldoende" && r12.includes("geen extra budget op de gok") && !r12.includes("bewezen verlies") && rij(12).geldwaarde == null, `${rij(12).score}: ${r12}`);

  console.log("5. Afkapping is geen telling; producten per product, alleen Shopping/PMax");
  // Jury: "De query heeft .limit(1000), terwijl november 1.092 zoekwoordrijen heeft"; "Demand Gen telt daardoor mee in #29, #33".
  check("#13 telt 1.092 zoekwoorden, niet 1000", rij(13).comments.startsWith("1.092 zoekwoorden"), rij(13).comments);
  check("#14 ook", rij(14).comments.startsWith("1.092 zoekwoorden"), rij(14).comments);
  check("#33 telt 250 verschillende Shopping-producten (niet 300 rijen, niet 380 met Demand Gen)", rij(33).comments.startsWith("250 producten"), rij(33).comments);
  check("#27 noemt 250 producten in de feed", rij(27).comments.includes("250 producten"), rij(27).comments);

  console.log("6. Zoektermen: fabrikantmerk is geen eigen merk, drempel als bedrag, dekking, geen 'Goed' bij veel kosten zonder conversie");
  // Jury: "Voor een dealer zijn [de drie merken] fabrikantmerken ... isMerkOfKernterm behandelt elk woord uit de
  // campagnenaam als kern"; "(kosten van minstens 3x de CPA van het type, US$517) ... leest als de drempel zelf".
  const merk = merkWoorden("Zitwerk.com");
  check("'zitwerk reviews' is eigen merk", soortZoekterm("zitwerk reviews", ECHO, merk) === "eigen_merk");
  check("'bravo sofa' in de Bravo-campagne is een campagnewoord, geen eigen merk", soortZoekterm("bravo sofa", BRAVO, merk) === "campagnewoord");
  const r18 = rij(18).comments;
  check("#18 zet de fabrikanttermen apart, met kosten", r18.includes("fabrikant-, product- of themawoord") && r18.includes("US$7.300"), r18);
  check("#18 noemt de drempel als bedrag, los van de CPA", /drempel US\$[\d.]+: 3x de CPA van het type \(US\$[\d.]+\)/.test(r18), r18);
  check("#18 noemt de dekking van het zoektermrapport", r18.includes("Het zoektermrapport dekt") && r18.includes("van de Search-kosten"), r18);
  // Review 11 december (I2): de groep als geheel (6 conversies op US$9.800, CPA 1,3x die van het type) is niet
  // aantoonbaar slechter; dat twee termen er nul hebben is een staart. Geen bedrag, wel de groepscijfers.
  check("#18 beoordeelt de fabrikanttermen als groep, niet per term", r18.includes("De groep als geheel converteert niet aantoonbaar slechter") && r18.includes("staart, geen bewijs") && r18.includes("CPA US$1.633 tegen US$1.294"), r18);
  check("#18 geeft de staart geen bedrag voor de top 5", rij(18).geldwaarde == null, String(rij(18).geldwaarde));

  console.log("7. Prestatie in de bestaansvragen, en de accountgezondheid");
  // Jury: "#34 geeft 'Goed' en #37 'Voldoende' voor Remarketing #2: $608 kosten en 0 conversies";
  // "#29 geeft 'Voldoende' met alleen 'controleer handmatig'"; "#44 leidt Merchant Center nog steeds alleen af".
  check("#34: remarketing zonder conversies is niet 'Goed'", rij(34).score === "Voldoende" && rij(34).comments.includes("0 conversies"), `${rij(34).score}: ${rij(34).comments}`);
  // Jury 17 december 2026: #34 en #37 gaven op hetzelfde feit Voldoende en Onvoldoende. Nu één bewijsregel voor beide
  // (Onvoldoende alleen boven de bewijsdrempel); hier is dat niet gehaald, dus beide Voldoende, en #37 niet "Goed".
  check("#37: op conversies bieden zonder één conversie is niet Goed, en hetzelfde oordeel als #34", rij(37).score !== "Goed" && rij(37).score === rij(34).score, `${rij(37).score} / ${rij(34).score}: ${rij(37).comments}`);
  check("#29: geen score zonder oordeel", rij(29).score === "Niet beoordeeld", `${rij(29).score}: ${rij(29).comments}`);
  check("#44 leest GA4 en het Merchant-id uit de data", rij(44).comments.includes("GA4: gekoppeld") && rij(44).comments.includes("123456789") && rij(44).comments.includes("Bedrijfsprofiel: lokale acties"), rij(44).comments);
  check("#44 is beoordeeld", rij(44).score === "Goed" || rij(44).score === "Voldoende", rij(44).score);
  check("#51 Accountgezondheid bestaat en ziet de afgekeurde advertenties", rij(51)?.score === "Onvoldoende" && rij(51).comments.includes("afgekeurde advertenties") && rij(51).comments.includes("beperkt door budget"), `${rij(51)?.score}: ${rij(51)?.comments}`);
  const sbGeenStatus = new FakeSupabase();
  zaai(sbGeenStatus);
  for (const c of sbGeenStatus.tables.ads_campaign_metadata ?? []) { delete c.primary_status; delete c.primary_status_reasons; }
  const geenStatus = await runSecondOpinionAudit(sbGeenStatus as never, KLANT, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const r51 = geenStatus.rows.find((r) => r.templateId === 51)!;
  check("#51 zonder primary_status: Niet beoordeeld, geen verzonnen 'Goed'", r51.score === "Niet beoordeeld", `${r51.score}: ${r51.comments}`);

  console.log("8. Presentatie: duizendtallen, handmatige punten buiten de score, top 5 met bedragen");
  // Jury: "Bedragen zonder duizendtalscheiding ('US$323318')"; "de handmatige punten in een checklist buiten de score";
  // "een top 5 van acties met bedragen bovenaan".
  const metVierCijfers = result.rows.filter((r) => /US\$\d{4}/.test(r.comments));
  check("geen bedrag zonder duizendtalscheiding", metVierCijfers.length === 0, metVierCijfers.map((r) => `#${r.templateId}: ${r.comments}`).join(" | "));
  check("de kopregel ook", !/US\$\d{4}/.test(ctx.kopregel ?? ""), String(ctx.kopregel));
  const exec = computeExecutiveSummary(result.rows);
  const website = result.rows.filter((r) => r.section === "Website");
  check("de handmatige punten staan in de checklist", website.length > 0 && website.every((w) => exec.handmatigeChecklist.some((h) => h.controlPoint === w.controlPoint)), String(exec.handmatigeChecklist.length));
  check("en tellen niet als 'niet beoordeeld'", exec.unscoredChecks === result.rows.filter((r) => r.score === "Niet beoordeeld" && r.method === "deterministic").length, `${exec.unscoredChecks}`);
  check("het vertrouwen noemt de checklist apart", exec.confidenceExplanation.includes("handmatige punten staan apart"), exec.confidenceExplanation);
  const top = exec.topActies;
  check("top 5: hoogstens vijf, grootste eerst", top.length > 0 && top.length <= 5 && top.every((t, i) => i === 0 || top[i - 1].geldwaarde >= t.geldwaarde), JSON.stringify(top));
  check("top 5 begint met de meetbreuk (de grootste geldwaarde)", top[0]?.templateId === 50 && top[0].actie.startsWith("Meting herstellen") && top[0].actie.includes("US$60.000 aankoopwaarde die de meting mist"), JSON.stringify(top[0]));
  check("elke actie in de top 5 noemt een bedrag", top.every((t) => /US\$[\d.]+/.test(t.actie)), top.map((t) => t.actie).join(" | "));
  const nep: AuditRowResult[] = [
    { ...rij(34), score: "Goed", geldwaarde: 99999, actie: "x" },
    { ...rij(12), isOverridden: true, overrideScore: "Goed" },
  ];
  check("een punt dat Goed is (ook na een override) komt niet in de top 5", topActies(nep).length === 0, JSON.stringify(topActies(nep)));
  const pdf = await renderSecondOpinionPdf({ clientName: "Zitwerk.com", mode: "full", rows: result.rows, summaries: result.sectionSummaries, generatedAt: "2026-12-11T10:00:00Z", context: ctx });
  check("de PDF rendert met de top 5 en de checklist", pdf.length > 1000 && pdf.subarray(0, 4).toString() === "%PDF");

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
