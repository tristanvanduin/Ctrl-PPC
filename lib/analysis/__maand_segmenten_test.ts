// Segmenten, periodes en rangordes van de maandanalyse.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__maand_segmenten_test.ts
//
// Op de echte fouten uit de eerste maandanalyse van Meubelvoorbeeld.com (november 2026):
// - "De hoogste non-converting search term is 'alfa leather sectional'" (339,72): plaats 6.
// - Uuradvies "zondag 12-16 ROAS 11,70x" op één periode (2025-10-01 t/m 2026-12-08), verkocht als
//   "de laatste 2 maanden", met uren eruit gelaten.
// - "In week 2026-11-16 is een breuklijn te identificeren" zonder weekdata per campagne.
// - Stap 7 met 500 + 300 ruwe rijen (id, client_id, synced_at) in de prompt.

import {
  verspillendeTermenInFocusmaand, termenZonderConversies, rangordeRegel, zoektermTabel,
  zoekwoordenGeaggregeerd, zoekwoordTabel, matchtypeVergelijking,
  schemaSamenvatting, formatSchemaSectie, apparaatDrempelSectie,
  zonderWeekclaim, bevatWeekclaim, MAX_RIJEN_STAP7,
  schemaBlokkenMetAdvies, apparatenMetAdvies, laadZoektermenMaanden, ZOEKTERMEN_MAAND_KOLOMMEN, campagnesPerTerm,
} from "./maand-segmenten";
import { readFileSync } from "node:fs";
import { zonderTermenBovenCampagne } from "../sync/invarianten";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + naam); } else { failed++; console.log("  FAIL  " + naam + "  " + detail); }
}

console.log("Rangorde van zoektermen zonder conversies (ads_search_terms_monthly, november 2026)");
const maandTermen = [
  { month: "2026-11-01", search_term: "bravo furniture", cost: 500.00, clicks: 300, conversions: 0 },
  { month: "2026-11-01", search_term: "bravo furniture", cost: 339.75, clicks: 200, conversions: 0 },
  { month: "2026-11-01", search_term: "bravo leather furniture", cost: 792.37, clicks: 400, conversions: 0 },
  { month: "2026-11-01", search_term: "alfa", cost: 509.46, clicks: 300, conversions: 0 },
  { month: "2026-11-01", search_term: "bravo leather", cost: 490.11, clicks: 280, conversions: 0 },
  { month: "2026-11-01", search_term: "alfa furniture", cost: 465.61, clicks: 260, conversions: 0 },
  { month: "2026-11-01", search_term: "alfa leather sectional", cost: 339.72, clicks: 77, conversions: 0 },
  { month: "2026-11-01", search_term: "alfa leather recliner", cost: 900.00, clicks: 77, conversions: 2 },
  { month: "2026-10-01", search_term: "oude term", cost: 5000, clicks: 9, conversions: 0 },
];
const zonder = termenZonderConversies(maandTermen, "2026-11");
check("'bravo furniture' is de hoogste, opgeteld over twee rijen (839,75)", zonder[0].search_term === "bravo furniture" && zonder[0].cost === 839.75, JSON.stringify(zonder[0]));
check("'alfa leather sectional' staat op plaats 6, niet 1", zonder.find((t) => t.search_term === "alfa leather sectional")?.rang === 6);
check("een term met conversies telt niet als non-converting", !zonder.some((t) => t.search_term === "alfa leather recliner"));
check("een andere maand telt niet mee", !zonder.some((t) => t.search_term === "oude term"));
const regel = rangordeRegel(zonder);
check("de rangorderegel noemt rang 1 en de regel voor 'de hoogste'", /1\. 'bravo furniture' 839,75/.test(regel) && /rang 1/.test(regel), regel);

console.log("\nVerspillende termen alleen uit de focusmaand, opgeteld, met een vaste kolomlijst");
const wasteful = [
  { id: "a1", client_id: "gads-9990001234", week_start: "2026-11-01", search_term: "alfa leather sectional", campaign_name: "Alfa TOF", ad_group_name: "Sectionals", impressions: 900, clicks: 77, cost: 339.72, match_type: "EXACT", created_at: "2026-12-08T19:00:00Z", term_status: "NONE" },
  { id: "a2", client_id: "gads-9990001234", week_start: "2026-12-01", search_term: "bravo furniture dealers near me", campaign_name: "Bravo TOF", ad_group_name: "Brand", impressions: 50, clicks: 9, cost: 11.62, match_type: "PHRASE", created_at: "2026-12-08T19:00:00Z", term_status: "NONE" },
];
const verspild = verspillendeTermenInFocusmaand(wasteful, "2026-11");
check("de decemberrij valt weg", verspild.length === 1 && verspild[0].search_term === "alfa leather sectional");
const tabel = zoektermTabel(verspild);
check("geen id, client_id of tijdstempel in de prompt", !/\bid\b|client_id|created_at|gads-9990001234/.test(tabel), tabel);
const veel = verspillendeTermenInFocusmaand(Array.from({ length: 500 }, (_, i) => ({ week_start: "2026-11-01", search_term: `term ${i}`, campaign_name: "C", ad_group_name: "A", cost: 500 - i, clicks: 1 })), "2026-11");
const veelTabel = zoektermTabel(veel);
check(`hooguit ${MAX_RIJEN_STAP7} rijen in de tabel, met de melding van de rest`, veelTabel.split("\n").filter((r) => /^\d+\tterm /.test(r)).length === MAX_RIJEN_STAP7 && /470 van de 500 rijen niet getoond/.test(veelTabel));

console.log("\nZoekwoorden geaggregeerd in plaats van 300 ruwe rijen");
const kw = [
  { id: "k1", client_id: "x", synced_at: "t", month: "2026-11-01", keyword_text: "alfa sofa", match_type: "EXACT", campaign_name: "C", ad_group_name: "A", impressions: 100, clicks: 10, cost: 40, conversions: 1, quality_score: 7 },
  { id: "k2", client_id: "x", synced_at: "t", month: "2026-10-01", keyword_text: "alfa sofa", match_type: "EXACT", campaign_name: "C", ad_group_name: "A", impressions: 80, clicks: 8, cost: 30, conversions: 0, quality_score: 7 },
  { id: "k3", client_id: "x", synced_at: "t", month: "2026-09-01", keyword_text: "alfa sofa", match_type: "EXACT", campaign_name: "C", ad_group_name: "A", impressions: 80, clicks: 8, cost: 999, conversions: 0, quality_score: 7 },
  { id: "k4", client_id: "x", synced_at: "t", month: "2026-11-01", keyword_text: "leather sofa", match_type: "PHRASE", campaign_name: "C", ad_group_name: "B", impressions: 300, clicks: 20, cost: 60, conversions: 0, quality_score: 5 },
];
const agg = zoekwoordenGeaggregeerd(kw, "2026-11", "2026-10");
check("één rij per zoekwoord, duurste eerst", agg.length === 2 && agg[0].keyword_text === "leather sofa");
check("de vorige maand ernaast, september telt niet mee", agg[1].cost === 40 && agg[1].cost_vorige_maand === 30);
check("geen id's in de tabel", !/\bid\b|client_id|synced_at/.test(zoekwoordTabel(agg)));
const mt = matchtypeVergelijking(agg);
check("de matchtypes zijn voorberekend", /EXACT: 100 impressies, 10 klikken/.test(mt) && /PHRASE: 300 impressies/.test(mt), mt);

console.log("\nHet uurschema met de echte periode en een minimum per blok");
const SCHEMA = [
  // De echte uurcellen van zondag 12-15 over de hele periode (afgerond).
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 12, cost: 3598, conversions: 21.0, conversions_value: 10923 },
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 13, cost: 4286, conversions: 11.8, conversions_value: 63 },
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 14, cost: 4139, conversions: 20.0, conversions_value: 6658 },
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 15, cost: 4134, conversions: 16.4, conversions_value: 5825 },
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "TUESDAY", hour_of_day: 20, cost: 900, conversions: 2, conversions_value: 40 },
];
const schema = schemaSamenvatting(SCHEMA);
const zondag = schema.blokken.find((b) => b.dag === "SUNDAY" && b.dagdeel === "middag 12-18");
check("het blok telt alle uren, ook 13 en 15", zondag?.kosten === 16157 && zondag?.conversies === 69.2, JSON.stringify(zondag));
check("ROAS van het hele blok is 1,45, geen 11,70", zondag?.roas != null && Math.abs(zondag.roas - 1.45) < 0.01, String(zondag?.roas));
check("dinsdagavond met 2 conversies: te weinig data", schema.blokken.find((b) => b.dag === "TUESDAY")?.genoegData === false);
const sectie = formatSchemaSectie(schema);
check("de echte periode staat in de kop", /één periode: 2025-10-01 t\/m 2026-12-08/.test(sectie), sectie);
check("en het verbod op 'de laatste 2 maanden'", /NIET "de laatste 2 maanden"/.test(sectie));
check("en 'te weinig data' in de tabel", /te weinig data/.test(sectie));
const geconcentreerd = schemaSamenvatting([
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 12, cost: 1000, conversions: 20, conversions_value: 20000 },
  { period_start: "2025-10-01", period_end: "2026-12-08", day_of_week: "SUNDAY", hour_of_day: 14, cost: 1000, conversions: 20, conversions_value: 400 },
]);
check("waarde in één uur: waarschuwing voor enkele orders", /enkele orders/.test(formatSchemaSectie(geconcentreerd)));

console.log("\nApparaten: venster en drempel");
const apparaten = apparaatDrempelSectie([
  { level: "account", device: "MOBILE", month: "2026-11-01", cost: 18823, conversions: 40.9, conversions_value: 2000 },
  { level: "account", device: "MOBILE", month: "2026-10-01", cost: 18612, conversions: 45.1, conversions_value: 50000 },
  { level: "campaign", device: "MOBILE", month: "2026-11-01", cost: 18823, conversions: 40.9, conversions_value: 2000 },
  { level: "account", device: "TABLET", month: "2026-11-01", cost: 781, conversions: 2.7, conversions_value: 10 },
  { level: "account", device: "DESKTOP", month: "2026-12-01", cost: 2030, conversions: 7.4, conversions_value: 10 },
], "2026-11");
check("campagnerijen tellen niet dubbel (mobiel 86 conversies over 2 maanden)", /MOBILE: 2 maanden samen 86,0 conversies/.test(apparaten), apparaten);
check("tablet: te weinig data", /TABLET: .*Te weinig data/.test(apparaten));
check("de lopende maand telt niet mee", !/DESKTOP/.test(apparaten));

console.log("\nGeen weekclaim zonder weekdata");
const runRegel = "CP - Alfa Editions [TOF Exact Match] Top Locations 2025 presteert ondergemiddeld afgelopen maand, waarbij CPA 86.0% stijgt ten opzichte van voorgaande maand en Omzet 94.4% daalt ten opzichte van voorgaande maand - In week 2026-11-16 is een breuklijn te identificeren, sinds dit moment presteert de campagne 31.4% minder op CPA en 94.4% minder op Omzet dan het accountgemiddelde";
check("de run-regel bevat een weekclaim", bevatWeekclaim(runRegel));
const schoon = zonderWeekclaim(runRegel);
// Alleen het weekdeel gaat eruit; of de maandvergelijking zelf klopt (hier niet: de CPA daalde
// -31,4%), toetst corrigeerMomClaims in __maand_logtoets_test.ts.
check("zonder weekdeel blijft de maandvergelijking staan", !bevatWeekclaim(schoon) && schoon.endsWith("ten opzichte van voorgaande maand") && !/In week/.test(schoon), schoon);
check("'sinds week 44' wordt geen weekclaim meer", !bevatWeekclaim(zonderWeekclaim("All visitors (AdWords) presteert ondergemiddeld - sinds week 44 is er een neerwaartse trend zichtbaar")));
check("'week 1 de mobile-bodcorrectie' (actieplan) is geen weekclaim", !bevatWeekclaim("Actieplan: week 1 de mobile-bodcorrectie en het pauzeren van remarketing."));

console.log("\nHet uurschema: de periode loopt door na de focusmaand, en conversies zijn ook leads");
const metFocus = formatSchemaSectie(schema, undefined, "2026-11");
check("de sectie zegt dat de periode voorbij november loopt, met de lopende maand", /loopt door tot 2026-12-08, dus voorbij 2026-11/.test(metFocus), metFocus);
check("en dat conversies ook leads met een vaste waarde zijn", /ook leads met een vaste waarde/.test(metFocus));
check("de blokken met advies: zondagmiddag wel, dinsdagavond niet", schemaBlokkenMetAdvies(schema).has("SUNDAY|middag 12-18") && !schemaBlokkenMetAdvies(schema).has("TUESDAY|avond 18-24"));
const apparatenOk = apparatenMetAdvies([
  { level: "account", device: "MOBILE", month: "2026-11-01", conversions: 40.9 }, { level: "account", device: "TABLET", month: "2026-11-01", conversions: 2.7 },
  { level: "campaign", device: "TABLET", month: "2026-11-01", conversions: 99 },
], "2026-11");
check("apparaten met advies: mobiel wel, tablet niet (campagnerijen tellen niet)", apparatenOk.has("MOBILE") && !apparatenOk.has("TABLET"));

console.log("\nZoektermen per maand: gepagineerd, ook boven 1.000 rijen");
// Een nep-Supabase die, net als PostgREST, nooit meer dan 1.000 rijen per aanvraag geeft en zonder
// order een willekeurige volgorde teruggeeft. November had 1.139 rijen; de duurste term zit achteraan.
function nepPostgrest(rijen: Record<string, unknown>[]) {
  return {
    from() {
      let filters: Array<(r: Record<string, unknown>) => boolean> = [];
      let orders: string[] = [];
      let van = 0, tot = Infinity;
      let kolommen: string[] | null = null;
      const b = {
        // Zoals PostgREST: alleen de gevraagde kolommen komen terug.
        select(k?: string) { kolommen = k && k !== "*" ? k.split(",").map((x) => x.trim()) : null; return b; },
        eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return b; },
        gte(k: string, v: string) { filters.push((r) => String(r[k]) >= v); return b; },
        lte(k: string, v: string) { filters.push((r) => String(r[k]) <= v); return b; },
        order(k: string) { orders.push(k); return b; },
        range(a: number, z: number) { van = a; tot = z; return b; },
        then(ok: (u: { data: Record<string, unknown>[]; error: null }) => unknown) {
          let uit = rijen.filter((r) => filters.every((f) => f(r)));
          uit = orders.length > 0 ? [...uit].sort((x, y) => orders.map((k) => String(x[k]).localeCompare(String(y[k]), undefined, { numeric: true })).find((c) => c !== 0) ?? 0) : [...uit].reverse();
          const k = kolommen;
          const blok = uit.slice(van, Math.min(tot + 1, van + 1000)).map((r) => (k ? Object.fromEntries(k.filter((x) => x in r).map((x) => [x, r[x]])) : r));
          filters = []; orders = []; van = 0; tot = Infinity; kolommen = null;
          return Promise.resolve(ok({ data: blok, error: null }));
        },
      };
      return b;
    },
  };
}
const NOVEMBER = [
  ...Array.from({ length: 1137 }, (_, i) => ({ id: i + 1, client_id: "k", month: "2026-11-01", search_term: `staart ${i}`, cost: 1, clicks: 1, conversions: 0, impressions: 1 })),
  { id: 2000, client_id: "k", month: "2026-11-01", search_term: "bravo furniture", cost: 500, clicks: 300, conversions: 0, impressions: 900 },
  { id: 2001, client_id: "k", month: "2026-11-01", search_term: "bravo furniture", cost: 339.75, clicks: 200, conversions: 0, impressions: 600 },
];
(async () => {
  const geladen = await laadZoektermenMaanden(nepPostgrest(NOVEMBER) as never, "k", "2026-10-01", "2026-11-30");
  check("alle 1.139 rijen geladen, niet 1.000", geladen.data.length === 1139 && geladen.afgekapt === false, String(geladen.data.length));
  const top = termenZonderConversies(geladen.data, "2026-11")[0];
  check("'bravo furniture' (839,75 over twee rijen) is rang 1", top?.search_term === "bravo furniture" && top.cost === 839.75, JSON.stringify(top));
  // Zonder paginering (zoals de oude query) valt de staart weg en daarmee hier de duurste term.
  const oud = await (nepPostgrest(NOVEMBER) as unknown as { from(): { select(): { eq(k: string, v: string): PromiseLike<{ data: Record<string, unknown>[] }> } } }).from().select().eq("client_id", "k");
  check("ter vergelijking: de oude query zonder paginering krijgt er 1.000", oud.data.length === 1000);
  const plafond = await laadZoektermenMaanden(nepPostgrest(NOVEMBER) as never, "k", "2026-10-01", "2026-11-30", 1000);
  check("boven het plafond: afgekapt gemeld", plafond.afgekapt === true);

  // Review fase A: ads_search_terms_wasteful telt 'bravo furniture' op over twee campagnes (830,35 en
  // 9,40) en zet de duurste campagne erbij. Stap 7 las 839,75 als bedrag van die ene campagne.
  const wasteful = [{ week_start: "2026-11-01", search_term: "bravo furniture", campaign_name: "Bravo TOF", ad_group_name: "g", match_type: "BROAD", impressions: 900, clicks: 310, cost: 839.75, conversions: 0 }];
  const maand = [
    { month: "2026-11-01", campaign_id: "1", campaign_name: "Bravo TOF", search_term: "bravo furniture", cost: 830.35, conversions: 0 },
    { month: "2026-11-01", campaign_id: "2", campaign_name: "Bravo BOF", search_term: "bravo furniture", cost: 9.40, conversions: 0 },
    { month: "2026-10-01", campaign_id: "3", campaign_name: "Oud", search_term: "bravo furniture", cost: 5, conversions: 0 },
  ];
  const opgeteld = verspillendeTermenInFocusmaand(wasteful, "2026-11", campagnesPerTerm(maand, "2026-11"));
  check("het aantal campagnes per term uit de maandtabel (2, niet 3: oktober telt niet)", opgeteld[0]?.campagnes === 2);
  check("de prompttabel zegt dat het bedrag over 2 campagnes is opgeteld", /Bravo TOF \(bedrag opgeteld over 2 campagnes\)/.test(zoektermTabel(opgeteld)), zoektermTabel(opgeteld));
  check("de veldnaam campaign_name blijft de naam (de zoekterm-toets leest dezelfde rijen)", opgeteld[0]?.campaign_name === "Bravo TOF");
  check("de route geeft de telling mee", /verspillendeTermenInFocusmaand\(searchRes\.data \?\? \[\], analysisMonth, campagnesPerTerm\(termRijen, analysisMonth\)\)/.test(readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url).pathname, "utf8")));

  // A6 (#76): de invariant "zoektermen niet groter dan hun campagne" in de echte keten van de route:
  // laadZoektermenMaanden (met zijn select) -> zonderTermenBovenCampagne. In de maandrun had campagne
  // 'Alfa TOF' in november aan termen 133.506 vertoningen en 5.431 klikken, tegen 4.845 en 1.532 voor
  // de campagne. Zonder campaign_id in de select liet de filter alles staan.
  const TERMEN_A6 = [
    { id: 1, client_id: "k", month: "2026-11-01", campaign_id: "100000000011", campaign_name: "Alfa TOF", ad_group_name: "g", search_term: "alfa", match_type: "BROAD", impressions: 131104, clicks: 4334, cost: 369.71, conversions: 0 },
    { id: 2, client_id: "k", month: "2026-11-01", campaign_id: "100000000011", campaign_name: "Alfa TOF", ad_group_name: "g", search_term: "alfa sofa", match_type: "EXACT", impressions: 2402, clicks: 1097, cost: 5100, conversions: 3 },
    { id: 3, client_id: "k", month: "2026-11-01", campaign_id: "333", campaign_name: "Bravo BOF", ad_group_name: "g", search_term: "bravo", match_type: "EXACT", impressions: 500, clicks: 50, cost: 100, conversions: 1 },
  ];
  const CAMPAGNES_A6 = [
    { campaign_id: "100000000011", campaign_name: "Alfa TOF", month: "2026-11-01", impressions: 4845, clicks: 1532, cost: 7410.06 },
    { campaign_id: "333", campaign_name: "Bravo BOF", month: "2026-11-01", impressions: 600, clicks: 51, cost: 101 },
  ];
  const ketting = await laadZoektermenMaanden(nepPostgrest(TERMEN_A6) as never, "k", "2026-10-01", "2026-11-30");
  check("de select levert campaign_id (de sleutel van de invariant)", ketting.data.every((r) => r.campaign_id != null) && ZOEKTERMEN_MAAND_KOLOMMEN.includes("campaign_id"), JSON.stringify(ketting.data[0]));
  const gefilterd = zonderTermenBovenCampagne(ketting.data, CAMPAGNES_A6);
  check("de termen van de campagne die boven haar campagne uitkomen, vallen eruit", !gefilterd.rijen.some((r) => r.campaign_name === "Alfa TOF") && gefilterd.overschrijdingen.length === 1, JSON.stringify(gefilterd.rijen));
  check("een campagne binnen de marge blijft staan", gefilterd.rijen.some((r) => r.search_term === "bravo"));
  // Een rij zonder campaign_id (oudere select, andere bron): terugval op een eenduidige campagnenaam.
  const zonderId = zonderTermenBovenCampagne(TERMEN_A6.map(({ campaign_id: _c, ...r }) => r), CAMPAGNES_A6);
  check("zonder campaign_id: terugval op de campagnenaam", !zonderId.rijen.some((r) => r.campaign_name === "Alfa TOF") && zonderId.rijen.length === 1);
  const dubbeleNaam = zonderTermenBovenCampagne(TERMEN_A6.map(({ campaign_id: _c, ...r }) => r), [...CAMPAGNES_A6, { ...CAMPAGNES_A6[0], campaign_id: "999" }]);
  check("een naam met twee campagne-ids: geen oordeel, de rijen blijven", dubbeleNaam.rijen.length === 3);

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
