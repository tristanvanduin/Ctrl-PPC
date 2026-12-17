// De Second Opinion na de review van 11 december 2026 (op 67ac73c). Geen netwerk, geen database (FakeSupabase),
// geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__review_1211_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// __jury_1211_test.ts legt de tegenvoorbeelden van de jury vast (wat de audit MOET zien). De review liet zien dat de
// nieuwe regels daarnaast valse positieven gaven op echte accounts: een account dat in februari begon kreeg bij elke
// actie "telt pas vanaf februari"; een account met vier conversies en wegvallend budget kreeg "telt niets meer sinds
// juli" en "Meting herstellen" bovenaan; #12 noemde een campagne "verlies" op een ROAS uit een maand zonder de
// offline import; een staart van fabrikanttermen met een normale groeps-CPA werd US$10.141 "zonder conversie"; een
// micro-actie leverde C$1,8 mln "waarde" in de top 5. Elk blok hieronder speelt zo'n geval na op VERZONNEN data
// (verzonnen namen en id's) en faalt op de code van 67ac73c.

import { FakeSupabase } from "../decision/__fake_supabase";
import { ontbrekendeKoppeling, runSecondOpinionAudit } from "./evaluator";
import { readFileSync } from "node:fs";
import { computeExecutiveSummary, TOP_ACTIES_UITLEG } from "./types";
import { accountSoort, mixVan, nietAankoopTekst, perActieAnalyse, soortVanActie, type ActieInfo, type ActieMaandRij } from "./conversiemix";
import { meetcontrole, type MaandRij } from "./meetcontrole";
import { beoordeelZoektermen, type ZoektermInvoer } from "./zoektermen";
import { BRONNEN_PER_PUNT } from "./bronnen";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail}`); }
};

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-11";
const EIND = "2026-11-01";
const geld = (b: number) => `€${new Intl.NumberFormat("nl-NL", { maximumFractionDigits: 0 }).format(b)}`;

/** De maanden van `van` t/m `tot` ("YYYY-MM-01"). */
function maanden(van: string, tot: string): string[] {
  const uit: string[] = [];
  let [j, m] = van.split("-").map(Number);
  for (;;) {
    const s = `${j}-${String(m).padStart(2, "0")}-01`;
    if (s > tot) break;
    uit.push(s);
    m++; if (m > 12) { m = 1; j++; }
  }
  return uit;
}

type Actie = { id: string; naam: string; categorie: string; type?: string; primair?: boolean };
type Reeks = Record<string, Record<string, [number, number]>>; // maand -> actie-id -> [conversies, waarde]

interface Account {
  klant: string;
  naam: string;
  kosten: Record<string, number>; // per maand
  acties: Actie[];
  reeks: Reeks;
  campagnes?: Array<{ naam: string; type: string; strategie?: string }>;
  campagneMaand?: Array<{ naam: string; type: string; kosten: number; conversies: number; waarde: number }>;
  budgetverlies?: Array<[string, number]>;
  actieRijenVanaf?: string; // de cijfers per actie beginnen pas hier (de sync van ads_conversion_action_monthly)
}

function zaai(sb: FakeSupabase, a: Account) {
  sb.seed("accounts", [{ client_id: a.klant, name: a.naam, source: "google-ads", external_id: a.klant.replace("gads-", ""), agency_id: null, currency: "EUR" }]);
  const alleMaanden = Object.keys(a.kosten).sort();
  sb.seed("ads_account_monthly", alleMaanden.map((month) => {
    const r = Object.values(a.reeks[month] ?? {});
    return { client_id: a.klant, month, cost: a.kosten[month], conversions: r.reduce((s, x) => s + x[0], 0), conversions_value: r.reduce((s, x) => s + x[1], 0) };
  }));
  sb.seed("ads_conversion_actions", a.acties.map((x) => ({
    client_id: a.klant, conversion_action_id: x.id, name: x.naam, category: x.categorie, status: "ENABLED", type: x.type ?? "WEBPAGE", origin: "WEBSITE",
    primary_for_goal: x.primair ?? true, include_in_conversions_metric: x.primair ?? true,
  })));
  sb.seed("ads_conversion_action_monthly", alleMaanden.filter((m) => !a.actieRijenVanaf || m >= a.actieRijenVanaf).flatMap((month) => Object.entries(a.reeks[month] ?? {}).map(([id, [conversions, conversions_value]]) => ({
    client_id: a.klant, month, campaign_id: "c1", campaign_name: "Zoeken algemeen", conversion_action_id: id, conversion_action_name: a.acties.find((x) => x.id === id)!.naam, conversions, conversions_value,
  }))));
  const campagnes = a.campagnes ?? [{ naam: "Zoeken algemeen", type: "SEARCH" }];
  sb.seed("ads_campaign_metadata", campagnes.map((c) => ({
    client_id: a.klant, campaign_id: c.naam, campaign_name: c.naam, campaign_type: c.type, bidding_strategy: c.strategie ?? "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, budget_amount: 500, serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null,
  })));
  sb.seed("ads_campaign_monthly", (a.campagneMaand ?? []).map((c) => ({ client_id: a.klant, month: EIND, campaign_name: c.naam, campaign_type: c.type, cost: c.kosten, conversions: c.conversies, conversions_value: c.waarde })));
  sb.seed("ads_campaign_impression_share", (a.budgetverlies ?? []).map(([campaign_name, search_budget_lost_is]) => ({ client_id: a.klant, month: EIND, campaign_name, search_budget_lost_is, search_rank_lost_is: 0.1, daily_budget: 50 })));
}

async function audit(a: Account) {
  const sb = new FakeSupabase();
  zaai(sb, a);
  const result = await runSecondOpinionAudit(sb as never, a.klant, "full", undefined, { vandaag: VANDAAG, koppeling: null });
  const rij = (id: number) => result.rows.find((r) => r.templateId === id)!;
  return { result, rij, exec: computeExecutiveSummary(result.rows) };
}

/** Elke maand van `van` t/m november 2026 dezelfde reeks. */
function vlak(van: string, perActie: Record<string, [number, number]>): Reeks {
  return Object.fromEntries(maanden(van, EIND).map((m) => [m, { ...perActie }]));
}

async function main() {
  console.log("B1. Een meetbreuk telt tegen het begin van het account, niet tegen de kalender");
  // Review: "een account (eerste maand met kosten: feb 2026). #10 Onvoldoende: 'Event Live Chat' (micro) telt pas
  // vanaf februari 2026. Die maand is de eerste maand van het account."
  {
    const van = "2026-02-01";
    const a: Account = {
      klant: "gads-9990000001", naam: "Nieuwbouw Keukens", kosten: Object.fromEntries(maanden(van, EIND).map((m) => [m, 2000])),
      acties: [{ id: "1", naam: "Live chat", categorie: "CONTACT" }, { id: "2", naam: "Offerte", categorie: "SUBMIT_LEAD_FORM" }],
      reeks: vlak(van, { "1": [12, 0], "2": [8, 0] }),
    };
    const { rij, exec } = await audit(a);
    check("een account dat in februari begon: #50 geen meetbreuk", !rij(50).comments.includes("Meetbreuk") && !rij(50).comments.includes("telt pas vanaf"), `${rij(50).score}: ${rij(50).comments}`);
    check("en #10 geen Onvoldoende", rij(10).score !== "Onvoldoende" && !rij(10).comments.includes("telt pas vanaf"), `${rij(10).score}: ${rij(10).comments}`);
    check("en geen 'Meting herstellen' in de top 5", !exec.topActies.some((t) => t.actie.startsWith("Meting herstellen")), JSON.stringify(exec.topActies));
  }
  // Review: "een account (vier conversies in totaal, uitgaven vanaf juli rond AU$30 per maand): #10 en #50
  // Onvoldoende: 'Purchase' telt pas vanaf april 2026 en telt niets meer sinds juli 2026; top 5 op 1: Meting herstellen."
  {
    const kosten: Record<string, number> = {};
    for (const m of maanden("2025-12-01", EIND)) kosten[m] = m < "2026-07-01" ? 400 : 30;
    const reeks: Reeks = {};
    for (const m of maanden("2025-12-01", EIND)) reeks[m] = { "1": [0, 0], "2": [0, 0] };
    reeks["2026-04-01"] = { "1": [1, 120], "2": [0, 0] };
    reeks["2026-05-01"] = { "1": [1, 90], "2": [1, 0] };
    reeks["2026-06-01"] = { "1": [1, 80], "2": [0, 0] };
    const a: Account = {
      klant: "gads-9990000002", naam: "Kleine Webwinkel", kosten,
      acties: [{ id: "1", naam: "Aankoop", categorie: "PURCHASE" }, { id: "2", naam: "Winkelwagen", categorie: "ADD_TO_CART", primair: false }],
      reeks,
    };
    const { rij, exec } = await audit(a);
    check("vier conversies en wegvallend budget: #50 geen meetbreuk", !rij(50).comments.includes("Meetbreuk") && !rij(50).comments.includes("telt niets meer"), `${rij(50).score}: ${rij(50).comments}`);
    check("en #10 geen Onvoldoende", rij(10).score !== "Onvoldoende", `${rij(10).score}: ${rij(10).comments}`);
    check("en geen 'Meting herstellen' in de top 5", !exec.topActies.some((t) => t.actie.startsWith("Meting herstellen")), JSON.stringify(exec.topActies));
    // Eén conversie bij weinig kosten is geen tempo: daarna AU$800 aan kosten "voorspelde" er vier.
    const een = perActieAnalyse([
      { month: "2026-04-01", campaign_name: "x", conversion_action_id: "1", conversion_action_name: "App-aankoop", conversions: 1, conversions_value: 68 },
      { month: "2026-04-01", campaign_name: "x", conversion_action_id: "2", conversion_action_name: "Aankoop", conversions: 2, conversions_value: 480 },
    ], [], EIND, { kostenPerMaand: new Map([["2026-03-01", 21], ["2026-04-01", 182], ["2026-05-01", 326], ["2026-06-01", 278], ["2026-07-01", 36], ["2026-08-01", 80], ["2026-09-01", 30], ["2026-10-01", 30], ["2026-11-01", 25]]), accountVanaf: "2026-03-01", maxKans: 0.05 });
    check("één conversie bij AU$182 is geen tempo: geen breuk, ook al kwamen er daarna AU$800 aan kosten", !!een && een.breuken.length === 0, JSON.stringify(een?.breuken));
    // De regel zelf: dezelfde reeks met kosten die doorlopen IS een breuk (de verwachting volgt de uitgaven).
    const rijen: ActieMaandRij[] = maanden("2025-12-01", EIND).map((m) => ({ month: m, campaign_name: "x", conversion_action_id: "1", conversion_action_name: "Aankoop", conversions: m >= "2026-04-01" && m <= "2026-06-01" ? 6 : m < "2026-04-01" ? 6 : 0, conversions_value: 0 }));
    const doorlopend = perActieAnalyse(rijen, [], EIND, { kostenPerMaand: new Map(maanden("2025-12-01", EIND).map((m) => [m, 400])), maxKans: 0.05 });
    check("dezelfde actie met 6 per maand en doorlopende kosten: wel een breuk (stopt)", !!doorlopend?.breuken[0]?.stopt, JSON.stringify(doorlopend?.breuken));
  }
  // Review: "een account (vanaf jun 2026, de enige actie telt vanaf aug): #50 Onvoldoende 'Meetbreuk ...
  // (100% van de telling)'; top 5 op 1: Meting herstellen ... (AU$22.079). Het gaat om een actie die werkt."
  {
    const kosten: Record<string, number> = {};
    for (const m of maanden("2024-12-01", EIND)) kosten[m] = 3000;
    const reeks: Reeks = {};
    for (const m of maanden("2024-12-01", EIND)) reeks[m] = { "1": [20, 0], "2": m >= "2026-05-01" ? [10, 4000] : [0, 0] };
    const a: Account = {
      klant: "gads-9990000003", naam: "Tuinhuis Direct", kosten,
      acties: [{ id: "1", naam: "Formulier", categorie: "SUBMIT_LEAD_FORM" }, { id: "2", naam: "Aankoop nieuw", categorie: "PURCHASE" }],
      reeks,
    };
    const { rij, exec, result } = await audit(a);
    check("een actie die begint en daarna normaal telt: #50 geen Onvoldoende daarom", rij(50).score !== "Onvoldoende", `${rij(50).score}: ${rij(50).comments}`);
    check("de ROAS en de waarde per conversie lopen over de maanden sinds de waarde gemeten wordt (geen 'dekt niet' door lege maanden ervoor)", !rij(50).comments.includes("dekt de advertentiekosten") && !rij(50).comments.includes("De waarde per conversie loopt"), rij(50).comments);
    check("maar wel het voorbehoud met naam en maand", rij(50).comments.includes("Voorbehoud: 'Aankoop nieuw'") && rij(50).comments.includes("telt pas vanaf mei 2026"), rij(50).comments);
    check("#10 is geen Onvoldoende, wel met de actie die erbij kwam", rij(10).score !== "Onvoldoende" && rij(10).comments.includes("Erbij gekomen"), `${rij(10).score}: ${rij(10).comments}`);
    check("geen 'Meting herstellen' in de top 5", !exec.topActies.some((t) => t.actie.startsWith("Meting herstellen")), JSON.stringify(exec.topActies));
    check("vorig jaar is niet vergelijkbaar (de actie telde niet het hele venster)", (result.context?.kopregel ?? "").includes("niet vergelijkbaar, meetbreuk in het venster ('Aankoop nieuw')"), String(result.context?.kopregel));
  }
  // #10 neemt geen breuk over zolang #50 te weinig maanden heeft.
  {
    const van = "2026-08-01";
    const reeks: Reeks = { "2026-08-01": { "1": [30, 0] }, "2026-09-01": { "1": [30, 0] }, "2026-10-01": { "1": [0, 0] }, "2026-11-01": { "1": [0, 0] } };
    const a: Account = { klant: "gads-9990000004", naam: "Snelstart", kosten: Object.fromEntries(maanden(van, EIND).map((m) => [m, 1000])), acties: [{ id: "1", naam: "Bellen", categorie: "PHONE_CALL_LEAD" }], reeks };
    const { rij } = await audit(a);
    check("vier maanden data: #50 Niet beoordeeld", rij(50).score === "Niet beoordeeld", `${rij(50).score}: ${rij(50).comments}`);
    check("en #10 neemt geen meetbreuk over", rij(10).score !== "Onvoldoende" && !rij(10).comments.includes("Werkt niet naar behoren"), `${rij(10).score}: ${rij(10).comments}`);
  }

  console.log("I1. #12: verlies alleen met bewijs, ROAS alleen in een webshop met complete waardemeting");
  {
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 20000]));
    // Een webshop: aankopen domineren, account-CPA 100, ROAS 3. Een winkelwagenactie (micro) stopt in september:
    // dat raakt de verkoopwaarde niet, dus de ROAS per campagne blijft tellen.
    const reeks: Reeks = {};
    for (const m of maanden("2025-01-01", EIND)) reeks[m] = { "1": [200, 60000], "2": m <= "2026-08-01" ? [30, 0] : [0, 0] };
    const a: Account = {
      klant: "gads-9990000005", naam: "Lampenwinkel", kosten, acties: [{ id: "1", naam: "Aankoop", categorie: "PURCHASE" }, { id: "2", naam: "Winkelwagen", categorie: "ADD_TO_CART", primair: false }], reeks,
      campagnes: [{ naam: "Goed", type: "SEARCH" }, { naam: "Duur", type: "SEARCH" }, { naam: "Klein", type: "SEARCH" }, { naam: "Lage ROAS", type: "SEARCH" }, { naam: "Lage ROAS klein", type: "SEARCH" }],
      campagneMaand: [
        { naam: "Goed", type: "SEARCH", kosten: 5000, conversies: 60, waarde: 18000 },
        { naam: "Duur", type: "SEARCH", kosten: 3000, conversies: 5, waarde: 2000 },   // CPA 600 bij een lat van 150: bewijs
        { naam: "Klein", type: "SEARCH", kosten: 23, conversies: 0, waarde: 0 },       // AU$23 en 0 conversies: geen bewijs
        { naam: "Lage ROAS", type: "SEARCH", kosten: 1000, conversies: 10, waarde: 1000 }, // ROAS 1 tegen 3: onder 0,5x
        { naam: "Lage ROAS klein", type: "SEARCH", kosten: 100, conversies: 1, waarde: 50 }, // te weinig kosten voor een ROAS-oordeel
      ],
      budgetverlies: [["Goed", 0.3], ["Duur", 0.5], ["Klein", 0.4], ["Lage ROAS", 0.35], ["Lage ROAS klein", 0.25]],
    };
    const { rij, exec } = await audit(a);
    const t = rij(12).comments;
    check("#12: de rendabele campagne krijgt meer budget (Onvoldoende: gemiste kans)", rij(12).score === "Onvoldoende" && /Rendabel genoeg voor meer budget: Goed/.test(t), `${rij(12).score}: ${t}`);
    // Jury 17 december 2026 (plan punt 5): in een webshop is de ROAS de maat, niet de CPA. Een ROAS van minstens 1 onder
    // het account is "onder het accountrendement" (of dat verlies is, hangt van de marge af); een ROAS ONDER 1 is verlies
    // bij elke marge (review 17 december 2026: 'Duur' met ROAS 0,67 kreeg "hangt van de marge af" en geen bedrag).
    check("#12: 'Duur' (ROAS 0,67) is bewezen verlies op de ROAS, niet 'onder het accountrendement'", /bewezen verlies \(ROAS onder 1[^:]*\): [^.]*Duur/.test(t) && !/onder het accountrendement[^:]*\): [^.]*Duur/.test(t), t);
    check("een micro-actie die stopt, zet de ROAS per campagne niet uit", rij(50).comments.includes("'Winkelwagen' (micro) telt niets meer") && !t.includes("ROAS per campagne telt hier niet mee"), `${rij(50).comments} || ${t}`);
    check("#12: 'Lage ROAS' (ROAS 1,00) is onder het accountrendement (relatief aan de account-ROAS), geen verlies", /onder het accountrendement[^:]*\): [^.]*Lage ROAS/.test(t) && t.includes("0,5x de account-ROAS") && !/bewezen verlies[^:]*\): [^.]*Lage ROAS/.test(t), t);
    check("#12: 'Klein' (23 euro, 0 conversies) is geen verlies, maar 'nog niet te beoordelen'", /Nog niet te beoordelen[^:]*: [^;]*Klein/.test(t) && !/bewezen verlies[^:]*\): [^.]*Klein,/.test(t), t);
    check("#12: 'Lage ROAS klein' (100 euro) krijgt geen ROAS-oordeel", !/bewezen verlies[^:]*\): [^.]*Lage ROAS klein/.test(t), t);
    // Het bedrag op het ROAS-pad is wat de waarde niet terugverdiende: Duur 3000 - 2000 = 1000; Lage ROAS (ROAS 1) telt niet.
    check("#12: het bedrag is de kosten die de waarde niet terugverdiende (1.000)", rij(12).geldwaarde === 1000 && (rij(12).actie ?? "").includes("niet terugverdiende"), `${rij(12).geldwaarde} ${rij(12).actie}`);
    check("de top 5 heeft een uitleg van het bedrag", TOP_ACTIES_UITLEG.includes("kosten zonder bewezen opbrengst") && exec.topActies.length > 0);
  }
  {
    // Een leadaccount met een Shopping-campagne: geen ROAS in #50 en #12.
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 10000]));
    const a: Account = {
      klant: "gads-9990000006", naam: "Bouwbedrijf", kosten, acties: [{ id: "1", naam: "Offerte", categorie: "REQUEST_QUOTE" }, { id: "2", naam: "Chat", categorie: "CONTACT" }],
      reeks: vlak("2025-01-01", { "1": [40, 400], "2": [60, 1200] }),
      campagnes: [{ naam: "Shopping", type: "SHOPPING", strategie: "MANUAL_CPC" }, { naam: "Zoeken", type: "SEARCH" }],
      campagneMaand: [{ naam: "Shopping", type: "SHOPPING", kosten: 4000, conversies: 40, waarde: 160 }],
      budgetverlies: [["Shopping", 0.4]],
    };
    const { rij, result } = await audit(a);
    check("leadaccount met Shopping: geen ROAS in de kopregel", !(result.context?.kopregel ?? "").includes("ROAS"), String(result.context?.kopregel));
    check("en geen ROAS-verlies in #12", !rij(12).comments.includes("ROAS"), rij(12).comments);
    check("en geen ROAS-bevinding in #50", !/ROAS over/.test(rij(50).comments), rij(50).comments);
  }
  {
    // Een leadaccount met een strategie op waarde: dan telt de ROAS wel.
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 10000]));
    const a: Account = {
      klant: "gads-9990000007", naam: "Leasebedrijf", kosten, acties: [{ id: "1", naam: "Gekwalificeerd", categorie: "QUALIFIED_LEAD", type: "UPLOAD_CLICKS" }],
      reeks: vlak("2025-01-01", { "1": [50, 30000] }),
      campagnes: [{ naam: "Zoeken", type: "SEARCH", strategie: "TARGET_ROAS" }],
    };
    const { result } = await audit(a);
    check("leadaccount met tROAS: de ROAS staat in de kopregel", (result.context?.kopregel ?? "").includes("ROAS"), String(result.context?.kopregel));
  }

  console.log("I2. Fabrikanttermen: de groep als geheel, niet de staart per term");
  const basis: Omit<ZoektermInvoer, "zoektermen"> = {
    type: "SEARCH", typeVanCampagne: new Map([["CP - Bravo [Exact]", "SEARCH"], ["Algemeen", "SEARCH"]]), actieveCampagnes: ["CP - Bravo [Exact]", "Algemeen"],
    uitsluitingen: { perNiveau: { shared_set: 10 }, perCampagne: { "CP - Bravo [Exact]": 5, Algemeen: 5 } }, accountNaam: "Zitbank.nl", vensterKort: "november 2026",
    rijp: true, dagenSindsEinde: 11, vertragingDagen: 7, geld, campagneKosten: null,
  };
  // 500 Bravo-termen van 20 euro (10.000), 18 conversies verspreid; generiek 3.000 met 6 conversies. CPA type ~542,
  // groep ~556: normaal. Vrijwel elke term heeft 0 conversies.
  const staart = [
    ...Array.from({ length: 500 }, (_, i) => ({ search_term: `bravo bank model ${i}`, campaign_name: "CP - Bravo [Exact]", clicks: 5, cost: 20, conversions: i < 18 ? 1 : 0 })),
    ...Array.from({ length: 30 }, (_, i) => ({ search_term: `hoekbank ${i}`, campaign_name: "Algemeen", clicks: 5, cost: 100, conversions: i < 6 ? 1 : 0 })),
  ];
  const s1 = beoordeelZoektermen({ ...basis, zoektermen: staart });
  check("een staart met een normale groeps-CPA: geen bedrag", s1.geld == null, JSON.stringify(s1.geld));
  check("en de tekst zegt dat het een staart is", s1.comments.includes("niet aantoonbaar slechter") && s1.comments.includes("staart, geen bewijs"), s1.comments);
  check("en geen 'Voldoende' alleen daarom", s1.score === "Goed", `${s1.score}: ${s1.comments}`);
  // Dezelfde groep met 1 conversie op 10.000 (CPA 10.000 tegen ~1.860 voor het type): aantoonbaar slechter.
  const slecht = staart.map((t) => (t.campaign_name === "CP - Bravo [Exact]" ? { ...t, conversions: Number(t.search_term.split(" ").pop()) < 1 ? 1 : 0 } : t));
  const s2 = beoordeelZoektermen({ ...basis, zoektermen: slecht });
  check("een groep die aantoonbaar slechter converteert: niet Goed, met het bedrag boven de CPA van het type", s2.score !== "Goed" && !!s2.geld && s2.comments.includes("aantoonbaar slechter") && (s2.geld?.actie ?? "").includes("kosten boven de CPA van het type"), `${s2.score}: ${JSON.stringify(s2.geld)} ${s2.comments}`);
  check("een groep eigen merk van (afgerond) 0 euro staat er niet", !beoordeelZoektermen({ ...basis, zoektermen: [...staart, { search_term: "zitbank", campaign_name: "Algemeen", clicks: 1, cost: 0.3, conversions: 0 }] }).comments.includes("eigen-merkterm(en) zonder conversie (€0"));
  check("de generieke groep is samengevat", s1.comments.includes("Generieke termen: 30 termen, €3.000 kosten, 6 conversies"), s1.comments);

  console.log("I3. Het bedrag van #50: alleen gemiste aankoopwaarde, begrensd op de kosten");
  {
    // Een micro-actie met een absurde waarde stopt: geen bedrag. Een aankoopactie stopt: de gemiste waarde.
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 700]));
    const reeks: Reeks = {};
    for (const m of maanden("2025-01-01", EIND)) reeks[m] = { "1": [40, 0], "2": m <= "2026-08-01" ? [300, 150000] : [0, 0] };
    const a: Account = { klant: "gads-9990000008", naam: "Fietsonderdelen", kosten, acties: [{ id: "1", naam: "Aankoop", categorie: "PURCHASE" }, { id: "2", naam: "Checkout gestart", categorie: "BEGIN_CHECKOUT" }], reeks };
    const { rij, exec } = await audit(a);
    check("een micro-actie die stopt: wel een meetbreuk", rij(50).comments.includes("'Checkout gestart' (micro) telt niets meer sinds september 2026"), rij(50).comments);
    check("maar geen bedrag in de top 5 (geen C$1,8 mln aan 'waarde')", !exec.topActies.some((t) => t.templateId === 50 && t.actie.startsWith("Meting herstellen")), JSON.stringify(exec.topActies));
  }

  console.log("I4. #34 en #37: geen 'Goed' zonder prestatiecijfers");
  {
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 5000]));
    const a: Account = {
      klant: "gads-9990000009", naam: "Badkamerwinkel", kosten, acties: [{ id: "1", naam: "Aankoop", categorie: "PURCHASE" }], reeks: vlak("2025-01-01", { "1": [50, 20000] }),
      campagnes: [{ naam: "Zoeken", type: "SEARCH" }, { naam: "Remarketing bezoekers", type: "DISPLAY" }],
    };
    const { rij } = await audit(a);
    check("#34 zonder campagnecijfers: Niet beoordeeld", rij(34).score === "Niet beoordeeld", `${rij(34).score}: ${rij(34).comments}`);
    const b = await audit({ ...a, campagneMaand: [{ naam: "Remarketing bezoekers", type: "DISPLAY", kosten: 0, conversies: 0, waarde: 0 }] });
    check("#34 met 0 kosten: niet actief, geen Goed", b.rij(34).score === "Voldoende" && b.rij(34).comments.includes("niet actief"), `${b.rij(34).score}: ${b.rij(34).comments}`);
    check("#37 met 0 kosten: Niet beoordeeld", b.rij(37).score === "Niet beoordeeld", `${b.rij(37).score}: ${b.rij(37).comments}`);
    check("#12, #34 en #37 rusten ook op de campagnecijfers per maand", [12, 34, 37].every((id) => BRONNEN_PER_PUNT[id].includes("campagneMaand")));
    check("#10 rust ook op de cijfers per actie (een mislukte lezing is geen 'niets gesynchroniseerd')", BRONNEN_PER_PUNT[10].includes("conversiePerActie"));
  }

  console.log("I5. DEFAULT is geen micro-actie");
  {
    const def: ActieInfo = { id: "1", name: "Bestelling (oud)", category: "DEFAULT", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true, includeInConversionsMetric: true };
    check("DEFAULT zonder meer: overig, niet micro", soortVanActie(def) === "overig");
    check("DEFAULT met een waarde: aankoop", soortVanActie(def, true) === "aankoop");
    check("DEFAULT met type *_PURCHASE: aankoop", soortVanActie({ ...def, type: "GOOGLE_ANALYTICS_4_PURCHASE" }) === "aankoop");
    check("DEFAULT met GA4-gebeurtenis purchase: aankoop", soortVanActie({ ...def, ga4EventName: "purchase" }) === "aankoop");
    const rijen: ActieMaandRij[] = [{ month: EIND, campaign_name: "x", conversion_action_id: "1", conversion_action_name: "?", conversions: 50, conversions_value: 0 }, { month: EIND, campaign_name: "x", conversion_action_id: "2", conversion_action_name: "Bel", conversions: 10, conversions_value: 0 }];
    check("accountSoort: 'overig' domineert, dan null (de oude regel)", accountSoort(mixVan(rijen, [{ ...def }, { ...def, id: "2", category: "PHONE_CALL_LEAD" }])) === null);
    // De webshop met een oude aankoopactie in DEFAULT, met waarde, door de hele audit.
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 8000]));
    const a: Account = {
      klant: "gads-9990000010", naam: "Tegelhandel", kosten, acties: [{ id: "1", naam: "Bestelling (oud)", categorie: "DEFAULT" }],
      reeks: vlak("2025-01-01", { "1": [80, 32000] }),
      campagnes: [{ naam: "Shopping", type: "SHOPPING", strategie: "TARGET_ROAS" }],
    };
    const { rij, result } = await audit(a);
    check("#9: geen 'Micro-acties sturen de biedingen mee' voor de enige aankoopactie", rij(9).score !== "Onvoldoende" && !rij(9).comments.includes("Micro-acties"), `${rij(9).score}: ${rij(9).comments}`);
    check("en de webshop houdt zijn ROAS", (result.context?.kopregel ?? "").includes("ROAS"), String(result.context?.kopregel));
  }

  console.log("I6. Vorig jaar per actie alleen als de cijfers per actie dat jaar dekken");
  {
    const kosten = Object.fromEntries(maanden("2024-12-01", EIND).map((m) => [m, 6000]));
    const a: Account = {
      klant: "gads-9990000011", naam: "Matrasland", kosten, acties: [{ id: "1", naam: "Aankoop", categorie: "PURCHASE" }],
      reeks: vlak("2024-12-01", { "1": [60, 18000] }), actieRijenVanaf: "2025-10-01",
    };
    const { result } = await audit(a);
    const kop = result.context?.kopregel ?? "";
    check("cijfers per actie vanaf oktober 2025: geen 'telt in maar één van de twee jaren'", !kop.includes("telt in maar één"), kop);
    check("wel de vergelijking op accountniveau, met het voorbehoud", kop.includes("Jaar daarvoor: ROAS") && kop.includes("per actie niet te toetsen: cijfers per actie vanaf oktober 2025"), kop);
  }

  console.log("Klein: micro-acties heten geen leads, #9 met een primaire micro-actie, #50 zonder conversies");
  {
    const mix = mixVan([
      { month: EIND, campaign_name: "x", conversion_action_id: "1", conversion_action_name: "Kar", conversions: 300, conversions_value: 0 },
      { month: EIND, campaign_name: "x", conversion_action_id: "2", conversion_action_name: "Koop", conversions: 20, conversions_value: 5000 },
    ], [
      { id: "1", name: "Kar", category: "ADD_TO_CART", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true, includeInConversionsMetric: true },
      { id: "2", name: "Koop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", primaryForGoal: true, includeInConversionsMetric: true },
    ]);
    check("een account dat vooral micro-acties telt: 'micro-acties', niet 'leads/calls'", !!mix && nietAankoopTekst(mix).startsWith("micro-acties"), mix ? nietAankoopTekst(mix) : "geen mix");
    const kosten = Object.fromEntries(maanden("2025-01-01", EIND).map((m) => [m, 1000]));
    const reeks = vlak("2025-01-01", { "1": [300, 0], "2": [20, 5000] });
    reeks[EIND] = { "1": [0, 0], "2": [20, 5000] };
    const a: Account = {
      klant: "gads-9990000012", naam: "Kookwinkel", kosten, reeks,
      acties: [{ id: "1", naam: "Winkelwagen", categorie: "ADD_TO_CART" }, { id: "2", naam: "Aankoop", categorie: "PURCHASE" }],
    };
    const { rij, result } = await audit(a);
    check("#9: een primaire micro-actie zonder telling in het venster is geen 'Goed'", rij(9).score === "Voldoende" && rij(9).comments.includes("Micro-acties staan in de conversiekolom"), `${rij(9).score}: ${rij(9).comments}`);
    check("de kopregel noemt micro-acties, niet leads/calls", (result.context?.kopregel ?? "").includes("vooral micro-acties") && !(result.context?.kopregel ?? "").includes("leads/calls"), String(result.context?.kopregel));
  }
  {
    const rijen: MaandRij[] = maanden("2025-12-01", EIND).map((month) => ({ month, cost: 300, conversions: 0, conversions_value: 0 }));
    const m = meetcontrole(rijen, EIND, false, geld);
    check("#50 zonder één conversie in 12 maanden: Niet beoordeeld, geen 'Geen meetafwijkingen: .'", m.score === "Niet beoordeeld" && !m.comments.includes("Geen meetafwijkingen: .") && m.comments.includes("Geen enkele conversie"), `${m.score}: ${m.comments}`);
  }

  {
    // Review 11 december 2026: een gekoppelde klant kreeg vier controles "niet beoordeeld" met alleen een
    // info-regel zonder klant en zonder oorzaak. Nu een waarschuwing met clientId en wat ontbrak.
    const zonderId = ontbrekendeKoppeling("k1", null, null);
    check("koppeling: zonder customerId zegt de log dat", zonderId?.ontbreekt === "customerId" && zonderId.clientId === "k1");
    const kapot = ontbrekendeKoppeling("k1", "123", { ok: false, toestand: "kapot", agencyId: "b1", melding: "x", reden: "invalid_grant", opnieuwKoppelen: true });
    check("koppeling: zonder bruikbare bureaukoppeling de toestand, het bureau en de reden", kapot?.ontbreekt === "credentials" && kapot.toestand === "kapot" && kapot.agencyId === "b1" && kapot.reden === "invalid_grant", JSON.stringify(kapot));
    check("koppeling: met beide niets te melden", ontbrekendeKoppeling("k1", "123", { ok: true, credentials: {} as never, agencyId: "b1" }) === null);
    const bron = readFileSync("lib/second-opinion/evaluator.ts", "utf8");
    check("koppeling: de log staat op warn", /logger\.warn\("\[second-opinion\] geen bruikbare Google-koppeling[^"]*", ontbreekt\)/.test(bron));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
