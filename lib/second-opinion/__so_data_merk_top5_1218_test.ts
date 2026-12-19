// De Second Opinion na de jury van 18 december 2026 (ronde 5, gemiddeld 6,0): de structurele punten naast de recente stand,
// het bieden en de website. Geen netwerk, geen database (FakeSupabase), geen model. Draaien:
//   tsx --tsconfig ./tsconfig.json lib/second-opinion/__so_data_merk_top5_1218_test.ts
//
// WAAROM DEZE TEST BESTAAT
//
// De jury vond op drie echte accounts: een lege top 5 (alleen bewezen verspilling telde); een merkvariant met een spelfout die
// niet als merk telde (en zo een PMax-campagne "zonder merk" op ~4x in plaats van ~2,6x); feedmerken en een tikfout van een
// feedmerk als generieke zoekterm; een brede zoekcampagne die meer uitgaf aan de termen van een andere campagne dan die
// campagne zelf, met "zo is broad match bedoeld"; dezelfde zoektermen in Search en PMax zonder één zin in #27; de
// uitsluitingen op PMax ongelezen (bron "leeg"); de doelgroeplijsten ongelezen (#35 "Niet beoordeeld"); verwijderde
// Auto-Apply-uitsluitingen alleen in #41; micro-acties zonder waarde die "de biedingen sturen" bij bieden op waarde; een
// GA4-verhouding als dekking gelezen in plaats van tegen de eigen norm; heropgestarte campagnes als "nieuw"; een herbouw van
// PMax per merk die niet als herstart telde; een splitsing als "budget al verlaagd"; een pin-noemer op de assetrijen; "1%"
// zelden vertoond bij 63%; een Catch-opzet zonder voor/na; budgetten die heen en weer gingen zonder toets.
//
// LES UIT DE VORIGE RONDE: drie reparaties schoten door. Elke toets hier heeft daarom ook het TEGENVOORBEELD: wat niet mag
// veranderen (een kort merk telt nooit als variant, een product zonder feedwoord ook niet; bieden op CONVERSIES met micro-acties
// blijft Onvoldoende; een budget dat alleen omhoog ging is niet "heen en weer"; een nieuwe campagne met een ander voorvoegsel
// is geen splitsing; een GA4-gat onder de eigen norm blijft een gat).
//
// REVIEW 18 DECEMBER 2026 (blok 9 en verder, en aanpassingen in de blokken erboven): ook deze reparaties schoten door. Een
// productsoortwoord dat één letter van een feedmerk verschilde, of het eerste woord van een merk als "Leder Italia", maakte
// van elke generieke term een merkterm (#18, #30); #9 ging bij bieden op waarde naar Voldoende met dode aankoopacties in de
// kolom; #42 kreeg een bedrag over drie maanden van een gestopte campagne; #29 en #40 telden hetzelfde merk twee keer en #29
// gaf een bandbreedte die alleen het plafond was; een spelvariant met "for women" of "by <ander merk>" telde als merk; drie
// exacte zinnen met de merknaam heetten "merkuitsluitingen"; de uitsluitingen op PMax werden stil op 1000 rijen afgekapt; een
// splitsing stond ook als "budget al verlaagd". Elke reparatie heeft hier haar tegenvoorbeeld.
//
// Alles is VERZONNEN: namen ("Kopkuip", "Vuurmerk", "Zettora", "Brank"), datums, tijden, budgetten en bedragen. De VORM volgt
// de jurybevindingen; geen reeks, startdatum, tijdstip of budget komt van een klant (review 18 december 2026: een eerdere
// versie van dit bestand had een echte budgetreeks, echte startdatums en tijden, en heette toch "verzonnen").

import { FakeSupabase } from "../decision/__fake_supabase";
import * as kansen from "./kansen";
import * as toetsen from "./echte-toetsen";
import * as zoektermen from "./zoektermen";
import * as typen from "./types";
import { runSecondOpinionAudit } from "./evaluator";
import type { AuditRowResult } from "./types";

let passed = 0, failed = 0;
const check = (name: string, cond: boolean, detail = "") => {
  if (cond) { passed++; console.log(`  ok  ${name}`); }
  else { failed++; console.log(`  FAIL  ${name}  ${detail.slice(0, 1500)}`); }
};
/** Een functie uit een module die op de basis nog niet bestaat: dan faalt de toets, in plaats van dat het bestand niet laadt. */
const fn = <T>(mod: unknown, naam: string): T | null => (typeof (mod as Record<string, unknown>)[naam] === "function" ? (mod as Record<string, T>)[naam] : null);

global.fetch = (async () => { throw new Error("geen netwerk in deze test"); }) as unknown as typeof fetch;

const VANDAAG = "2026-12-18";
const MAANDEN = Array.from({ length: 24 }, (_, i) => {
  const d = new Date(Date.UTC(2024, 11 + i, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
});
const NOV = "2026-11-01";

// ── 1. #20: de pin-noemer ──

function blokPins() {
  console.log("1. #20 vastpinnen: de noemer is het aantal koppen in de advertentie");
  const koppen15 = JSON.stringify(Array.from({ length: 15 }, (_, i) => `Kop ${i + 1}`));
  const koppen4 = JSON.stringify(["A", "B", "C", "D"]);
  const q = toetsen.rsaKwaliteit(
    [{ ad_id: "1", impressions: 800, headlines: koppen15 }, { ad_id: "2", impressions: 600, headlines: koppen4 }, { ad_id: "3", impressions: 40, headlines: koppen4 }],
    [],
    [
      // Advertentie 1: twee assetrijen met vertoningen, één vast op positie 1 (jury: telde als "de helft vast").
      { ad_id: "1", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "1", field_type: "HEADLINE", pinned_field: null },
      // Advertentie 2 (tegenvoorbeeld): vier koppen, twee vast: dat IS de helft.
      { ad_id: "2", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "2", field_type: "HEADLINE", pinned_field: "HEADLINE_2" },
      { ad_id: "2", field_type: "HEADLINE", pinned_field: null }, { ad_id: "2", field_type: "HEADLINE", pinned_field: null },
      // Advertentie 3: alles vast, maar 40 vertoningen: te weinig om de rotatie te beoordelen.
      { ad_id: "3", field_type: "HEADLINE", pinned_field: "HEADLINE_1" }, { ad_id: "3", field_type: "HEADLINE", pinned_field: "HEADLINE_2" },
    ],
  ) as ReturnType<typeof toetsen.rsaKwaliteit> & { alleenPositie1?: number };
  check("P1 een RSA met 15 koppen en 1 vast is niet zwaar gepind; 2 van 4 wel; onder 100 vertoningen niet", q.zwaarGepind === 1, JSON.stringify(q));
  check("P2 pins alleen op positie 1 worden apart geteld (gangbaar)", q.alleenPositie1 === 1, JSON.stringify(q));
}

// ── 2. Merk en zoektermen ──

function blokMerk() {
  console.log("2. Merkvarianten, feedmerken, vreemde termen, Search en PMax");
  const categorieWoorden = fn<(p: Array<{ title: string }>, m: string[]) => Set<string>>(kansen, "categorieWoorden");
  const cat = categorieWoorden ? categorieWoorden([
    { title: "Kopkuip Drinkfles 1L - Zwart" }, { title: "Kopkuip Drinkfles 600ml - Blauw" }, { title: "Kopkuip Lunchbox Groot" }, { title: "Kopkuip Lunchbox Klein - Zwart" },
  ], ["kopkuip"]) : new Set<string>();
  const isMerk = kansen.isMerkterm as unknown as (t: string, m: string[], b?: Set<string>, c?: Set<string>) => boolean;
  check("M1 een spelvariant met een productsoort uit de eigen feed telt als merk ('kopkiup drinkfles')", isMerk("kopkiup drinkfles", ["kopkuip"], new Set(), cat), [...cat].join(","));
  check("M2 ook in meervoud en met een verwisselde letter ('kopkuyp lunchboxs')", isMerk("kopkuyp lunchboxs", ["kopkuip"], new Set(), cat));
  check("M3 TEGENVOORBEELD: een spelvariant zonder productsoort uit de feed is geen merk ('kopkiup slippers')", !isMerk("kopkiup slippers", ["kopkuip"], new Set(), cat));
  check("M4 TEGENVOORBEELD: een kleur uit de feed telt niet als productsoort ('kopkiup zwart')", !isMerk("kopkiup zwart", ["kopkuip"], new Set(), cat));
  check("M5 TEGENVOORBEELD: een kort merk krijgt geen varianten ('fan drinkfles' bij merk 'fun')", !isMerk("fan drinkfles", ["fun"], new Set(), new Set(["drinkfles"])));
  check("M6 TEGENVOORBEELD (17c): een beschrijvend merk telt alleen met het domein, ook geen variant", !isMerk("teak tuinmeubels", ["tuinmeubelen"], new Set(["tuinmeubelen"]), new Set(["teak"])));
  // Review 18 december 2026: de variant schoot door.
  check("M7 TEGENVOORBEELD (review): een variant met een doelgroep ('kopkiup drinkfles for women') is geen merk", !isMerk("kopkiup drinkfles for women", ["kopkuip"], new Set(), cat));
  check("M8 TEGENVOORBEELD (review): een variant met een ander merk erin ('kopkiup lunchbox by zonnemerk') is geen merk", !isMerk("kopkiup lunchbox by zonnemerk", ["kopkuip"], new Set(), cat));
  check("M8b een koop- of maatwoord mag erbij ('kopkiup drinkfles 1l kopen')", isMerk("kopkiup drinkfles 1l kopen", ["kopkuip"], new Set(), cat));
  // GRENS, bewust vastgelegd: een variant die zelf een gewoon woord is, met alleen een productsoort uit de eigen feed, telt wel.
  // Zonder woordenboek niet te scheiden (zie isMerkVariant). De jury verwachtte op één account het omgekeerde voor zo'n term; daar
  // valt hij nu weg omdat het productsoortwoord in de merknaam van de feed zelf staat (M9b), niet door deze regel.
  check("M9 GRENS: 'kopkoip lunchbox' telt als merkvariant (een gewoon woord is niet te herkennen zonder woordenboek)", isMerk("kopkoip lunchbox", ["kopkuip"], new Set(), cat));
  const cat2 = categorieWoorden ? categorieWoorden([
    { title: "Kopkuip Drinkfles 1L", brand: "kopkuip" }, { title: "Kopkuip Drinkfles 600ml", brand: "kopkuip" },
    { title: "Kinder Sandalen - Rood", brand: "kopkuip sandalen" }, { title: "Kinder Sandalen - Blauw", brand: "kopkuip sandalen" },
  ] as never, ["kopkuip"]) : new Set<string>();
  check("M9b een productsoort die alleen in de feedmerknaam van het eigen merk staat ('Kopkuip Sandalen'), telt niet: 'kopkoip sandalen' is geen variant", !isMerk("kopkoip sandalen", ["kopkuip"], new Set(), cat2) && isMerk("kopkoip drinkfles", ["kopkuip"], new Set(), cat2), [...cat2].join(","));

  const isFeed = fn<(w: string[], m: Set<string>, c?: Set<string>) => boolean>(zoektermen, "isFeedMerkTerm");
  const feed = new Set(["zettora", "brimvo"]);
  check("F1 een feedmerk in de term is geen generieke term ('zettora bank')", !!isFeed && isFeed(["zettora", "bank"], feed));
  check("F2 een tikfout van een feedmerk ook niet ('zettor leren bank')", !!isFeed && isFeed(["zettor", "leren", "bank"], feed));
  check("F3 TEGENVOORBEELD: een gewone term blijft generiek ('leren hoekbank')", !!isFeed && !isFeed(["leren", "hoekbank"], feed));
  const soort = zoektermen.soortZoekterm as unknown as (t: string, c: string, m: Set<string>, f?: Set<string>, fc?: Set<string>) => string;
  check("F4 soortZoekterm: 'zettora bank' in een campagne zonder dat woord is geen 'overig' meer", soort("zettora bank", "Zoek | Banken", new Set(), feed) !== "overig");
  // Review 18 december 2026: een productsoortwoord dat één letter van een feedmerk verschilt ("bank" en "brank").
  const brank = new Set(["brank"]);
  const soortWoorden = new Set(["bank", "hoekbank", "fauteuil"]);
  check("F5 TEGENVOORBEELD (review): een productsoort die één letter van een feedmerk verschilt, blijft generiek ('elektrische bank met chaise')", !!isFeed && !isFeed(["elektrische", "bank", "met", "chaise"], brank, soortWoorden));
  check("F6 het feedmerk zelf telt nog wel ('brank bank'), en zijn tikfout ook ('brannk')", !!isFeed && isFeed(["brank", "bank"], brank, soortWoorden) && isFeed(["brannk"], brank, soortWoorden));
  check("F6b soortZoekterm: 'moderne leren bank' blijft 'overig' naast het feedmerk 'brank'", soort("moderne leren bank", "Zoek | Algemeen", new Set(), brank, soortWoorden) === "overig");
  const feedMerkenFn = fn<(p: Array<{ title: string; brand: string }>) => { merken: Set<string>; categorie: Set<string>; naamWoorden: Set<string> }>(kansen, "feedMerken");
  const producten = [
    ...["Leder Italia Hoekbank Roma", "Leder Italia Fauteuil Nero"].map((title) => ({ title, brand: "Leder Italia" })),
    ...["Brank Leder Hoekbank", "Brank Leder Fauteuil"].map((title) => ({ title, brand: "Brank" })),
    ...["Zettora Leder Bank", "Zettora Stof Bank"].map((title) => ({ title, brand: "Zettora" })),
    ...["Vuurmerk Editions Vuurtafel", "Vuurmerk Editions Vuurschaal"].map((title) => ({ title, brand: "Vuurmerk Editions" })),
    ...["Amerikaans Vuurglas Blauw", "Amerikaans Vuurglas Brons"].map((title) => ({ title, brand: "Amerikaans Vuurglas" })),
    // De eigen huislijn van de winkel noemt een fabrikant in de titel: die fabrikant blijft een merk.
    ...["Polyhout Tuinstoel", "Polyhout Tuinbank"].map((title) => ({ title, brand: "Polyhout" })),
    ...["Polyhout Tuinstoel Huislijn", "Polyhout Ligbed Huislijn"].map((title) => ({ title, brand: "Eigen Winkel" })),
  ];
  const fm = feedMerkenFn ? feedMerkenFn(producten) : { merken: new Set<string>(), categorie: new Set<string>(), naamWoorden: new Set<string>() };
  check("F7 TEGENVOORBEELD (review): het eerste woord van 'Leder Italia' is een productsoort (in de titels van twee andere merken) en geen feedmerk", !fm.merken.has("leder") && fm.categorie.has("leder") && fm.merken.has("lederitalia"), JSON.stringify([...fm.merken]));
  check("F8 'leder hoekbank' blijft generiek; 'leder italia bank' is een merkterm (twee woorden samen)", !!isFeed && !isFeed(["leder", "hoekbank"], fm.merken, fm.categorie) && isFeed(["leder", "italia", "bank"], fm.merken, fm.categorie));
  check("F9 het eerste woord telt alleen met een achtervoegsel als rest ('vuurmerk' uit 'Vuurmerk Editions'), niet bij 'Amerikaans Vuurglas'", fm.merken.has("vuurmerk") && !fm.merken.has("amerikaans") && fm.merken.has("amerikaansvuurglas"), JSON.stringify([...fm.merken]));
  check("F10 TEGENVOORBEELD (overcorrectie): een fabrikant in de titels van één ander merk (de huislijn) blijft een feedmerk", fm.merken.has("polyhout"), JSON.stringify([...fm.merken]));
  check("F11 voor campagnenamen telt het eerste woord wel ('amerikaans' in 'Amerikaans - PMax')", fm.naamWoorden.has("amerikaans") && !fm.naamWoorden.has("leder"), JSON.stringify([...fm.naamWoorden]));

  const vreemd = fn<typeof toetsen.vreemdeTermen>(toetsen, "vreemdeTermen");
  const termen = [
    { search_term: "vuurmerk tafel", campaign_name: "Zoek | Beton", cost: 400 },
    { search_term: "vuurmerk gas tafel", campaign_name: "Zoek | Beton", cost: 300 },
    { search_term: "betonnen vuurtafel", campaign_name: "Zoek | Beton", cost: 2000 },
    { search_term: "vuurmerk tafel", campaign_name: "Zoek | Vuurmerk Tafels", cost: 350 },
  ];
  const thema = (n: string) => zoektermen.themaWoorden(n);
  const v = vreemd ? vreemd(termen, new Set(["Zoek | Beton"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [];
  check("V1 een brede campagne die de merktermen van een andere campagne koopt (meer dan die campagne zelf), met beide bedragen", v.length === 1 && v[0].kosten === 700 && v[0].eigenaarKosten === 350 && v[0].woord === "vuurmerk", JSON.stringify(v));
  const v2 = vreemd ? vreemd(termen, new Set(["Zoek | Vuurmerk Tafels"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [{}];
  check("V2 TEGENVOORBEELD: de eigen campagne van het merk koopt haar eigen woord", v2.length === 0, JSON.stringify(v2));
  const v3 = vreemd ? vreemd([...termen.slice(2), { search_term: "vuurmerk tafel", campaign_name: "Zoek | Beton", cost: 10 }, termen[3]], new Set(["Zoek | Beton"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema) : [{}];
  check("V3 TEGENVOORBEELD: een paar dollar aan zulke termen is geen bevinding", v3.length === 0, JSON.stringify(v3));
  // Review 18 december 2026: de tikfout van het merk telde niet mee (en zo bleef de brede campagne onder de drempel).
  const metTikfout = [...termen, { search_term: "vuurmrek tafel", campaign_name: "Zoek | Beton", cost: 250 }, { search_term: "vuurmrek", campaign_name: "Zoek | Vuurmerk Tafels", cost: 50 }];
  const v4 = vreemd ? (vreemd as unknown as (...a: unknown[]) => typeof v)(metTikfout, new Set(["Zoek | Beton"]), ["Zoek | Beton", "Zoek | Vuurmerk Tafels"], new Set(["vuurmerk"]), thema, new Set<string>()) : [];
  check("V4 een tikfout van het merkwoord telt aan beide kanten mee ('vuurmrek')", v4.length === 1 && v4[0].kosten === 950 && v4[0].termen === 3 && v4[0].eigenaarKosten === 400, JSON.stringify(v4));
  const bankTermen = [
    { search_term: "bank met chaise", campaign_name: "Zoek | Breed", cost: 900 }, { search_term: "brank bank", campaign_name: "Zoek | Brank Banken", cost: 100 },
    { search_term: "iets anders", campaign_name: "Zoek | Breed", cost: 100 },
  ];
  const v5 = vreemd ? (vreemd as unknown as (...a: unknown[]) => typeof v)(bankTermen, new Set(["Zoek | Breed"]), ["Zoek | Breed", "Zoek | Brank Banken"], new Set(["brank"]), thema, new Set(["bank"])) : [{}];
  check("V5 TEGENVOORBEELD (review): een productsoortwoord dat één letter van het merk verschilt ('bank' en 'brank'), is geen merkterm", v5.length === 0, JSON.stringify(v5));

  const ov = fn<typeof toetsen.searchPmaxOverlap>(toetsen, "searchPmaxOverlap");
  const o = ov ? ov(
    [{ search_term: "vuurtafel", campaign_name: "Zoek | Beton", cost: 100, conversions_value: 500 }, { search_term: "alleen zoek", campaign_name: "Zoek | Beton", cost: 50, conversions_value: 0 }],
    [{ search_term: "Vuurtafel", campaign_name: "PMax | Alles", cost: 80, conversions_value: 640 }, { search_term: "alleen pmax", campaign_name: "PMax | Alles", cost: 30, conversions_value: 0 }],
    new Set(["Zoek | Beton"]),
  ) : null;
  check("O1 dezelfde zoekterm in Search en PMax, met kosten en waarde aan beide kanten", !!o && o.termen === 1 && o.search.kosten === 100 && o.pmax.kosten === 80 && o.pmax.waarde === 640, JSON.stringify(o));
  // Review 18 december 2026: de jury telde op aanwezigheid in het zoektermrapport (ook met 0 kosten aan één kant).
  const o2 = ov ? ov(
    [{ search_term: "vuurtafel", campaign_name: "Zoek | Beton", cost: 100, conversions_value: 500 }, { search_term: "gasvuur", campaign_name: "Zoek | Beton", cost: 40, conversions_value: 0 }, { search_term: "stil", campaign_name: "Zoek | Beton", cost: 0, conversions_value: 0 }],
    [{ search_term: "vuurtafel", campaign_name: "PMax | Alles", cost: 80, conversions_value: 640 }, { search_term: "gasvuur", campaign_name: "PMax | Alles", cost: 0, conversions_value: 0 }, { search_term: "stil", campaign_name: "PMax | Alles", cost: 0, conversions_value: 0 }],
    new Set(["Zoek | Beton"]),
  ) : null;
  check("O2 een term die aan één kant 0 kosten had, telt mee (beide deden mee in de veiling)", !!o2 && o2.termen === 2 && o2.search.kosten === 140, JSON.stringify(o2));
  check("O3 TEGENVOORBEELD: een term met 0 kosten aan beide kanten telt niet", !!o2 && !o2.voorbeelden.includes("stil"), JSON.stringify(o2));
}

// ── 3. Herkomst en budgetgeschiedenis ──

function blokHerkomst() {
  console.log("3. Herstarts op inhoud, ketens, splitsingen en heen-en-weer");
  const loop = (naam: string, type: string, eerste: string, laatste: string, kosten: number, waarde = 0): toetsen.CampagneLoop => ({ naam, type, eerste, laatste, maanden: 2, kosten, waarde } as toetsen.CampagneLoop);
  const lopen = [
    loop("PMax: Smart Shopping - Vuurmerk Tafels", "PERFORMANCE_MAX", "2025-12-01", "2026-09-01", 100000, 800000),
    loop("Vuurmerk - Pmax - Feed Only", "PERFORMANCE_MAX", "2026-09-01", "2026-10-01", 4000, 10000),
    loop("Vuurmerk - PMax - Feed Only (US) - doel 640", "PERFORMANCE_MAX", "2026-10-01", "2026-11-01", 30000, 270000),
    loop("Tuinmerk - PMax - Feed Only", "PERFORMANCE_MAX", "2026-10-01", "2026-11-01", 3000, 9000),
  ];
  const her = (toetsen.herstarts as unknown as (l: toetsen.CampagneLoop[], b: string, e: string, m?: Set<string>) => Array<{ oud: toetsen.CampagneLoop; nieuw: toetsen.CampagneLoop }>)(lopen, "2025-12-01", NOV, new Set(["vuurmerk", "tuinmerk"]));
  check("H1 een herbouw met hetzelfde merk uit de feed in beide namen telt als herstart", her.some((h) => h.oud.naam.startsWith("PMax: Smart Shopping") && h.nieuw.naam === "Vuurmerk - Pmax - Feed Only"), JSON.stringify(her.map((h) => [h.oud.naam, h.nieuw.naam])));
  check("H2 TEGENVOORBEELD: een ander merk is geen herstart van die campagne", !her.some((h) => h.nieuw.naam.startsWith("Tuinmerk")), JSON.stringify(her.map((h) => [h.oud.naam, h.nieuw.naam])));
  const ketens = fn<typeof toetsen.herstartKetens>(toetsen, "herstartKetens");
  const k = ketens ? ketens(her as never) : [];
  check("H3 de herstarts als keten: Smart Shopping naar Feed Only naar het nieuwe doel", k.length === 1 && k[0].length === 3, JSON.stringify(k.map((x) => x.map((l) => l.naam))));
  const herOud = toetsen.herstarts([loop("PMax - Decor", "PERFORMANCE_MAX", "2025-12-01", "2026-05-01", 100), loop("PMax - Market", "PERFORMANCE_MAX", "2026-06-01", "2026-11-01", 100)], "2025-12-01", NOV);
  check("H4 TEGENVOORBEELD (17c): 'PMax - Decor' en 'PMax - Market' zijn geen herstart", herOud.length === 0);

  const reeksen = fn<typeof toetsen.budgetReeksen>(toetsen, "budgetReeksen");
  const r = reeksen ? reeksen([
    { campagne: "Zoek | Vuurmerk", datum: "2026-11-24", oud: 110, nieuw: 340 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-01", oud: 340, nieuw: 140 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-05", oud: 140, nieuw: 340 },
    { campagne: "Zoek | Vuurmerk", datum: "2026-12-12", oud: 140, nieuw: 170 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-01", oud: 50, nieuw: 60 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-05", oud: 60, nieuw: 70 },
    { campagne: "Zoek | Stijgend", datum: "2026-12-09", oud: 70, nieuw: 80 },
  ], VANDAAG) : [];
  const vm = r.find((x) => x.campagne === "Zoek | Vuurmerk");
  const st = r.find((x) => x.campagne === "Zoek | Stijgend");
  check("B1 vier wijzigingen in 30 dagen, deels teruggedraaid: heen en weer", !!vm && vm.instabiel, JSON.stringify(r));
  check("B2 een reeks met een stap die niet in de geschiedenis staat (340, daarna 'van 140'): een gat", !!vm && vm.gaten.length === 1 && vm.gaten[0].voor.datum === "2026-12-12", JSON.stringify(vm));
  check("B3 TEGENVOORBEELD: drie verhogingen op rij zijn geen heen en weer, en sluiten aan (geen gat)", !!st && !st.instabiel && st.gaten.length === 0, JSON.stringify(st));

  const split = fn<typeof toetsen.splitsingen>(toetsen, "splitsingen");
  const camp = [
    { campaign_name: "ZK - Merk Edities [TOF Exact] 2025", campaign_type: "SEARCH", start_date_time: "2025-03-14 10:21:09", budget_amount: 55 },
    { campaign_name: "ZK - Merk Edities [Hoekbank Exact] Dec 2026", campaign_type: "SEARCH", start_date_time: "2026-12-03 09:12:30", budget_amount: 90 },
    { campaign_name: "ZK - Merk Edities [Bank Exact] Dec 2026", campaign_type: "SEARCH", start_date_time: "2026-12-03 09:15:02", budget_amount: 35 },
    { campaign_name: "ZK - Ander Merk [TOF] 2026", campaign_type: "SEARCH", start_date_time: "2026-12-03 11:00:00", budget_amount: 30 },
  ];
  const sp = split ? split([{ campagne: "ZK - Merk Edities [TOF Exact] 2025", datum: "2026-12-03", oud: 300, nieuw: 55 }], camp) : [];
  check("S1 een verlaging op de dag dat twee campagnes met hetzelfde voorvoegsel starten, is een splitsing", sp.length === 1 && sp[0].naar.length === 2 && sp[0].naar.every((n) => n.naam.startsWith("ZK - Merk Edities")), JSON.stringify(sp));
  const sp2 = split ? split([{ campagne: "ZK - Merk Edities [TOF Exact] 2025", datum: "2026-11-17", oud: 300, nieuw: 55 }], camp) : [{}];
  check("S2 TEGENVOORBEELD: dezelfde verlaging twee weken eerder is geen splitsing (en een ander voorvoegsel telt nooit)", sp2.length === 0, JSON.stringify(sp2));

  // Review 18 december 2026: "zet weer aan" als kans voor een campagne die al een lopende opvolger heeft.
  const opv = fn<typeof toetsen.opvolgerVan>(toetsen, "opvolgerVan");
  const lopend = [{ naam: "Steenmerk - PMax - Feed Only (NL) - doel 7", type: "PERFORMANCE_MAX" }, { naam: "Zoek | Steenmerk", type: "SEARCH" }];
  check("OV1 een gestopte campagne met een lopende opvolger van hetzelfde merk en type", !!opv && opv({ naam: "Steenmerk - PMax - Feed Only", type: "PERFORMANCE_MAX" }, lopend, new Set(["steenmerk"])) === "Steenmerk - PMax - Feed Only (NL) - doel 7");
  check("OV2 TEGENVOORBEELD: een ander type of een ander merk is geen opvolger", !!opv && opv({ naam: "Tegelmerk - PMax", type: "PERFORMANCE_MAX" }, lopend, new Set(["steenmerk", "tegelmerk"])) === null && opv({ naam: "Steenmerk - Shopping", type: "SHOPPING" }, lopend, new Set(["steenmerk"])) === null);
}

// ── 4. Doelgroeplijsten ──

function blokLijsten() {
  console.log("4. #35: het aanbod aan doelgroeplijsten");
  const aanbod = fn<typeof toetsen.lijstAanbod>(toetsen, "lijstAanbod");
  const l = (name: string, type: string, display: number, search = 0, membership_status = "OPEN") => ({ name, type, size_for_display: display, size_for_search: search, membership_status, account_user_list_status: "ENABLED" });
  const a = aanbod ? aanbod([
    l("All visitors (AdWords)", "RULE_BASED", 4500, 6700), l("All visitors (AdWords) (system-defined)", "RULE_BASED", 4500, 6700),
    l("Bank en hoekbank bekeken 30d niet gekocht", "REMARKETING", 1200), l("Winkelwagen of afrekenen niet gekocht 30d", "REMARKETING", 150),
    l("Klantenlijst 1", "CRM_BASED", 1000), l("Shopping cart abandoners (Retail) (AdWords)", "RULE_BASED", 0), l("Similar to All visitors", "SIMILAR", 0),
    l("Oude lijst", "RULE_BASED", 900, 0, "CLOSED"),
  ]) : null;
  check("L1 lijsten op intentie (ook 'niet gekocht'), klantlijsten en algemene apart; dubbele systeemlijst één keer", !!a && a.gericht.length === 2 && a.klanten.length === 1 && a.algemeen.length === 1, JSON.stringify(a));
  check("L2 lege lijsten op winkelgedrag apart (ontbrekende e-commercegebeurtenissen); vergelijkbare en gesloten lijsten tellen niet", !!a && a.leegWinkel.length === 1 && !a.gericht.some((x) => /Oude/.test(x.naam)), JSON.stringify(a));
  // Review 18 december 2026: een winkelwagenlijst met tientallen leden en een kopers-lijst vielen stil weg.
  const b = aanbod ? aanbod([l("Winkelwagen of afrekenen niet gekocht 14d", "REMARKETING", 60), l("Kopers", "RULE_BASED", 9), l("Pagina over ons", "RULE_BASED", 40)]) : null;
  const klein = (b as unknown as { klein?: Array<{ naam: string }> } | null)?.klein ?? [];
  check("L3 kleine lijsten op intentie of klant (onder 100 leden) staan apart, een kleine algemene lijst niet", klein.length === 2 && klein.some((k) => /Winkelwagen/.test(k.naam)) && klein.some((k) => k.naam === "Kopers"), JSON.stringify(b));
}

// ── 5. De top 5 met kansen ──

function blokTop5() {
  console.log("5. Top 5: kansen met een bandbreedte, en nooit een lege pagina");
  const rij = (templateId: number, score: string, extra: Partial<AuditRowResult> = {}): AuditRowResult => ({ templateId, section: "Bieding / Budget", controlPoint: `Punt ${templateId}`, impact: "Hoog", complexity: "Laag", score, comments: "x", supportStatus: "supported", evidenceSources: [], confidence: "medium", method: "deterministic", ...extra } as AuditRowResult);
  const rows = [
    rij(12, "Onvoldoende", { kans: { laag: 4000, hoog: 6500, actie: "Meer budget voor X" } } as Partial<AuditRowResult>),
    rij(40, "Voldoende", { kans: { laag: 5000, hoog: 10000, actie: "Zet Y weer aan" } } as Partial<AuditRowResult>),
    rij(29, "Niet beoordeeld", { kans: { laag: 1, hoog: 99999, actie: "niet" } } as Partial<AuditRowResult>),
    rij(23, "Onvoldoende"),
  ];
  const kansenLijst = fn<(r: AuditRowResult[]) => Array<{ templateId: number; hoog: number }>>(typen, "kansenLijst");
  const k = kansenLijst ? kansenLijst(rows) : [];
  check("K1 kansen op bovengrens, niet uit een punt dat niet beoordeeld is", k.length === 2 && k[0].templateId === 40 && k[1].templateId === 12, JSON.stringify(k));
  const sam = typen.computeExecutiveSummary(rows) as ReturnType<typeof typen.computeExecutiveSummary> & { kansen?: unknown[]; topLeeg?: string | null };
  check("K2 zonder bewezen verspilling staat er een vaste zin met een verwijzing, en de kansen staan in de samenvatting", sam.topActies.length === 0 && typeof sam.topLeeg === "string" && /kansen/.test(sam.topLeeg!) && (sam.kansen ?? []).length === 2, JSON.stringify({ topLeeg: sam.topLeeg, kansen: sam.kansen }));
  const sam2 = typen.computeExecutiveSummary([rij(23, "Onvoldoende"), rij(9, "Onvoldoende")]) as typeof sam;
  check("K3 zonder kansen en zonder bedrag verwijst de zin naar de onvoldoende punten", typeof sam2.topLeeg === "string" && /#23/.test(sam2.topLeeg!), String(sam2.topLeeg));
  const sam3 = typen.computeExecutiveSummary([rij(18, "Onvoldoende", { geldwaarde: 500, actie: "Termen uitsluiten" })]) as typeof sam;
  check("K4 TEGENVOORBEELD: met een bewezen bedrag geen lege-zin", sam3.topActies.length === 1 && !sam3.topLeeg, JSON.stringify(sam3.topLeeg));
}

// ── 6. De audit op een verzonnen PMax-webshop (Kopkuip) ──

const K = "gads-9990061218";
const PA = "PMax | Kopkuip Alles";
const PB = "PMax | Bekers";
const RM = "Remarketing | Kopkuip";

interface KopkuipOpties {
  /** Een aankoopactie in de kolom die al lang niets meet (last_request_at, geen rijen in de reeks). */
  dodeAankoop?: boolean;
  /** Een belactie in de kolom die niets meet. */
  dodeLead?: boolean;
  /** Een actie in de kolom zonder rijen in de reeks, maar met een conversieverzoek van vorige week. */
  levendVerzoek?: boolean;
  /** De merknaam zelf als phrase-uitsluiting op PMax. */
  merkUitgesloten?: boolean;
  /** Zoveel extra PMax-uitsluitingen (voor de afkapping). */
  extraUitsluitingen?: number;
}

/**
 * FakeSupabase met het plafond van PostgREST: een lezing geeft hoogstens 1000 rijen terug, wat de query ook vraagt (review 18
 * december 2026: de fake kende die grens niet, en zo zag geen test dat een .limit(5000) stil op 1000 afkapte).
 */
class MetPostgrestPlafond extends FakeSupabase {
  from(table: string) {
    const b = super.from(table);
    const then = b.then.bind(b) as (f: (r: { data: unknown; error: unknown; count?: number | null }) => unknown) => Promise<unknown>;
    b.then = (f: (r: { data: unknown; error: unknown; count?: number | null }) => unknown) => then((r) => f(Array.isArray(r.data) && r.data.length > 1000 ? { ...r, data: r.data.slice(0, 1000) } : r));
    return b;
  }
}

async function kopkuip(strategie: string, o: KopkuipOpties = {}) {
  const sb = (o.extraUitsluitingen ?? 0) > 0 ? new MetPostgrestPlafond() : new FakeSupabase();
  sb.seed("accounts", [{ client_id: K, name: "Kopkuip", source: "google-ads", external_id: "9990061218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, budget: number) => ({
    client_id: K, campaign_id: naam, campaign_name: naam, campaign_type: "PERFORMANCE_MAX", bidding_strategy: strategie, bidding_strategy_target: strategie === "MAXIMIZE_CONVERSION_VALUE" ? 5 : 0, bidding_target_bron: "campagne", budget_amount: budget,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: "2025-01-01 00:00:00", experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: "777",
  });
  const rm = { ...meta(RM, 20), campaign_type: "DEMAND_GEN", bidding_strategy: "MAXIMIZE_CONVERSIONS", bidding_strategy_target: 0, shopping_merchant_id: null };
  sb.seed("ads_campaign_metadata", [meta(PA, 100), meta(PB, 50), rm]);
  const ACTIES = [
    { conversion_action_id: "aank", name: "Webwinkel aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
    { conversion_action_id: "ww", name: "Kopkuip (web) winkelwagen", category: "ADD_TO_CART", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_CUSTOM", ga4_event_name: "winkelwagen", primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
    ...(o.dodeAankoop ? [{ conversion_action_id: "oud", name: "Oude aankooptag", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2023-03-09 14:05:00" }] : []),
    ...(o.dodeLead ? [{ conversion_action_id: "bel", name: "Oude belactie", category: "PHONE_CALL_LEAD", status: "ENABLED", type: "AD_CALL", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null }] : []),
    ...(o.levendVerzoek ? [{ conversion_action_id: "nieuw", name: "Nieuwe aankooptag", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2026-12-11 08:00:00" }] : []),
  ];
  sb.seed("ads_conversion_actions", ACTIES.map((a) => ({ client_id: K, origin: "WEBSITE", ...a })));
  // Per campagne per maand: 120 aankopen (waarde 6000) en 300 winkelwagens (waarde 3 samen) op PA; 40 en 100 op PB.
  const actieRij = (month: string, c: string, id: string, n: number, w: number) => ({ client_id: K, month, campaign_id: c, campaign_name: c, conversion_action_id: id, conversion_action_name: ACTIES.find((a) => a.conversion_action_id === id)!.name, conversions: n, conversions_value: w, all_conversions: n });
  sb.seed("ads_conversion_action_monthly", MAANDEN.flatMap((m) => [actieRij(m, PA, "aank", 120, 6000), actieRij(m, PA, "ww", 300, 3), actieRij(m, PB, "aank", 40, 1600), actieRij(m, PB, "ww", 100, 1)]));
  sb.seed("ads_campaign_monthly", MAANDEN.flatMap((m) => [
    { client_id: K, month: m, campaign_id: PA, campaign_name: PA, campaign_type: "PERFORMANCE_MAX", cost: 1200, conversions: 420, conversions_value: 6003 },
    { client_id: K, month: m, campaign_id: PB, campaign_name: PB, campaign_type: "PERFORMANCE_MAX", cost: 500, conversions: 140, conversions_value: 1601 },
    { client_id: K, month: m, campaign_id: RM, campaign_name: RM, campaign_type: "DEMAND_GEN", cost: 100, conversions: 0, conversions_value: 0 },
  ]));
  sb.seed("ads_account_monthly", MAANDEN.map((m) => ({ client_id: K, month: m, cost: 1800, conversions: 560, conversions_value: 7604 })));
  // De feed: drinkflessen en lunchboxen van het eigen merk.
  sb.seed("ads_shopping_products", Array.from({ length: 8 }, (_, i) => ({ client_id: K, item_id: `kk-${i}`, title: i % 2 ? `Kopkuip Drinkfles ${i}00ml - Zwart` : `Kopkuip Lunchbox ${i}`, brand: "kopkuip", price: 20, availability: "IN_STOCK", status: "ELIGIBLE", issues: null, issue_severity: null })));
  sb.seed("ads_product_performance_monthly", Array.from({ length: 8 }, (_, i) => ({ client_id: K, month: NOV, campaign_name: i < 4 ? PA : PB, campaign_type: "PERFORMANCE_MAX", product_id: `kk-${i}`, product_title: `Product ${i}`, cost: 50 + i, conversions: i === 7 ? 0 : 20, conversions_value: i === 7 ? 0 : 900, impressions: 1000, clicks: 50 })));
  // PMax-zoektermen in november: het merk, een spelvariant met productsoort, een spelvariant zonder, en generiek.
  sb.seed("ads_pmax_search_terms_monthly", [
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkuip drinkfles", cost: 100, conversions: 10, conversions_value: 900 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkiup drinkfles", cost: 60, conversions: 6, conversions_value: 500 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "kopkiup slippers", cost: 20, conversions: 0, conversions_value: 0 },
    { client_id: K, month: NOV, campaign_name: PB, search_term: "rvs drinkfles", cost: 120, conversions: 4, conversions_value: 300 },
  ]);
  // Uitsluitingen op de PMax-campagnes (alleen PMax: de bron stond hier op "leeg").
  sb.seed("ads_negative_keywords", [
    ...Array.from({ length: 30 }, (_, i) => ({ client_id: K, level: "campaign", campaign_name: PA, ad_group_name: "", list_name: "", match_type: "PHRASE", keyword_text: i < 2 ? `kopkuip ${i}` : `gratis ${i}` })),
    ...Array.from({ length: 5 }, (_, i) => ({ client_id: K, level: "campaign", campaign_name: PB, ad_group_name: "", list_name: "", match_type: "EXACT", keyword_text: `goedkoop ${i}` })),
    ...(o.merkUitgesloten ? [{ client_id: K, level: "campaign", campaign_name: PB, ad_group_name: "", list_name: "", match_type: "PHRASE", keyword_text: "kopkuip" }] : []),
    ...Array.from({ length: o.extraUitsluitingen ?? 0 }, (_, i) => ({ client_id: K, level: "campaign", campaign_name: PB, ad_group_name: "", list_name: "", match_type: "EXACT", keyword_text: `extra ${String(i).padStart(5, "0")}` })),
  ]);
  sb.seed("ads_user_lists", [
    { client_id: K, user_list_id: "1", name: "All visitors (AdWords)", type: "RULE_BASED", size_for_search: 9000, size_for_display: 5000, membership_status: "OPEN", account_user_list_status: "ENABLED" },
    { client_id: K, user_list_id: "2", name: "Drinkfles bekeken 30d", type: "REMARKETING", size_for_search: 2000, size_for_display: 800, membership_status: "OPEN", account_user_list_status: "ENABLED" },
    { client_id: K, user_list_id: "3", name: "Klanten", type: "CRM_BASED", size_for_search: 1500, size_for_display: 900, membership_status: "OPEN", account_user_list_status: "ENABLED" },
    { client_id: K, user_list_id: "4", name: "Winkelwagen niet gekocht 14d", type: "REMARKETING", size_for_search: 300, size_for_display: 55, membership_status: "OPEN", account_user_list_status: "ENABLED" },
  ]);
  const run = await runSecondOpinionAudit(sb as never, K, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return { rij: (id: number) => run.rows.find((r) => r.templateId === id)!, run };
}

async function blokAudit() {
  console.log("6. De audit op een verzonnen PMax-webshop");
  const a = await kopkuip("MAXIMIZE_CONVERSION_VALUE");
  const r23 = a.rij(23), r9 = a.rij(9), r21 = a.rij(21), r26 = a.rij(26);
  const bron = a.run.context?.bronnen.find((b) => b.sleutel === "uitsluitingen");
  check("A1 de uitsluitingen op PMax worden gelezen: de bron staat op 'geladen'", bron?.status === "geladen", JSON.stringify(bron));
  // A2 aangepast (review 18 december 2026): twee phrase-zinnen MET de merknaam ('kopkuip 0', 'kopkuip 1') zijn geen
  // merkuitsluiting; de toets eiste eerst "2 met de eigen merknaam" en dat las als "het merk is al uitgesloten".
  check("A2 #23 noemt hoeveel uitsluitingen er op PMax al staan, en dat zinnen met de merknaam geen merkuitsluiting zijn", /35 uitsluitingszoekwoorden/.test(r23.comments) && /zonder merkuitsluiting: alleen 2 specifieke zin\(nen\) met de merknaam/.test(r23.comments) && /Sluit de merknaam uit in PMax/.test(r23.comments) && !/toch komt er merkverkeer door/.test(r23.comments), r23.comments);
  check("A3 #23 telt de spelvariant met productsoort als merk (160 van 300), niet die zonder", r23.comments.includes("(53%)") && /spelvariant 'kopkiup'/.test(r23.comments), r23.comments);
  check("A4 #9: bij bieden op waarde en micro-acties zonder waarde geen 'de biedingen mee', geen Onvoldoende op die grond", r9.score !== "Onvoldoende" && !/de biedingen mee/.test(r9.comments) && /niet de biedingen/.test(r9.comments), `${r9.score}: ${r9.comments}`);
  check("A5 #21 zegt niet 'stuurt dan op die acties' en adviseert geen aankoopdoel", !/stuurt dan op die acties/.test(r21.comments) && !/Overweeg een aankoopactie/.test(r21.comments), r21.comments);
  check("A6 #26 rekent de drempel met de kosten per aankoop, niet per winkelwagen", /kosten per aankoop van het type/.test(r26.comments), r26.comments);
  const r35 = a.rij(35);
  check("A7 #35 leest de doelgroeplijsten (ads_user_lists): een oordeel met de lijsten op intentie en de klanten", r35.score !== "Niet beoordeeld" && r35.score !== "Niet van toepassing" && /Drinkfles bekeken 30d/.test(r35.comments) && /Klanten/.test(r35.comments), `${r35.score}: ${r35.comments}`);
  check("A7b #35 noemt de kleine winkelwagenlijst apart (te klein om nu in te zetten), niet stil weg", /Te klein om nu apart in te zetten/.test(r35.comments) && /Winkelwagen niet gekocht 14d/.test(r35.comments), r35.comments);
  const bronP = a.run.context?.bronnen.find((x) => x.sleutel === ("pmaxUitsluitingen" as never));
  check("A10 de uitsluitingen op PMax hebben een eigen bron (een mislukte telling van Search en Shopping raakt #23 niet)", bronP?.status === "geladen", JSON.stringify(bronP));

  // TEGENVOORBEELD: hetzelfde account op Conversies maximaliseren: daar sturen de winkelwagens de biedingen wel.
  const b = await kopkuip("MAXIMIZE_CONVERSIONS");
  const b9 = b.rij(9), b21 = b.rij(21);
  check("A8 TEGENVOORBEELD: bij bieden op conversies sturen micro-acties de biedingen mee (Onvoldoende)", b9.score === "Onvoldoende" && /de biedingen mee/.test(b9.comments), `${b9.score}: ${b9.comments}`);
  check("A9 TEGENVOORBEELD: #21 waarschuwt dan wel dat het doel op die acties stuurt", /stuurt dan op die acties/.test(b21.comments), b21.comments);
}

// ── 9. Review 18 december 2026: #9 dode acties, #23 merkuitsluiting en afkapping ──

async function blokReviewAudit() {
  console.log("9. Review: #9 dode acties in de kolom, #23 merkuitsluiting en afkapping");
  // #9: bieden op waarde met micro-acties zonder waarde is Voldoende (A4), maar NIET met een dode aankoopactie in de kolom.
  const dood = await kopkuip("MAXIMIZE_CONVERSION_VALUE", { dodeAankoop: true });
  const d9 = dood.rij(9);
  check("D1 TEGENVOORBEELD (review): bieden op waarde met een dode aankoopactie in de kolom blijft Onvoldoende, met de datum van de laatste conversie", d9.score === "Onvoldoende" && /Dood in de kolom/.test(d9.comments) && /'Oude aankooptag' \(aankoop; laatste conversie 9 mrt 2023\)/.test(d9.comments), `${d9.score}: ${d9.comments}`);
  const lead = await kopkuip("MAXIMIZE_CONVERSION_VALUE", { dodeLead: true });
  const l9 = lead.rij(9);
  check("D2 een dode belactie (geen aankoop) staat erbij, maar maakt het geen Onvoldoende", l9.score === "Voldoende" && /'Oude belactie'/.test(l9.comments), `${l9.score}: ${l9.comments}`);
  const levend = await kopkuip("MAXIMIZE_CONVERSION_VALUE", { levendVerzoek: true });
  const v9 = levend.rij(9);
  check("D3 TEGENVOORBEELD: een actie zonder rijen in de reeks maar met een verzoek van vorige week is niet dood", !/Dood in de kolom/.test(v9.comments) && v9.score !== "Onvoldoende", `${v9.score}: ${v9.comments}`);

  const merk = await kopkuip("MAXIMIZE_CONVERSION_VALUE", { merkUitgesloten: true });
  const m23 = merk.rij(23);
  check("U1 de merknaam zelf als phrase-uitsluiting telt als merkuitsluiting (en dan: 'toch komt er merkverkeer door')", /1 op de merknaam zelf/.test(m23.comments) && /toch komt er merkverkeer door/.test(m23.comments), m23.comments);
  const veel = await kopkuip("MAXIMIZE_CONVERSION_VALUE", { extraUitsluitingen: 5200 });
  const g23 = veel.rij(23);
  check("U2 met het plafond van PostgREST (1000 rijen per lezing) en meer dan het leesplafond: 'ondergrens', niet stil afgekapt", /5\.235 uitsluitingszoekwoorden/.test(g23.comments) && /ondergrens/.test(g23.comments), g23.comments.slice(0, 900));
}


// ── 7. De audit op een verzonnen Search + PMax-webshop (Tuinvuur, met het feedmerk Vuurmerk) ──

const T = "gads-9990071218";
const BETON = "Zoek | Beton";
const VM = "Zoek | Vuurmerk Tafels";
const MERK = "Zoek | Merk";
const HEROP = "Zoek | Oude Actie";
const PM = "PMax | Alles";

const SPL = "ZK - Merk Edities [TOF] 2025";
const SPL_HB = "ZK - Merk Edities [Hoekbank] Dec 2026";
const SPL_BK = "ZK - Merk Edities [Bank] Dec 2026";

interface TuinvuurOpties {
  /** De review-uitbreiding: een campagne met een verlaging en budgetverlies, een gedeeld budget en een tikfout van het merk. */
  review?: boolean;
  /** Met de twee nieuwe campagnes die de verlaging tot een splitsing maken (standaard bij review). */
  splitsing?: boolean;
  /** Zoveel brede zoekwoorden in de merkcampagne (standaard 5 van 6). */
  merkBreed?: number;
}

async function tuinvuur(o: TuinvuurOpties = {}) {
  const review = !!o.review;
  const metSplitsing = review && o.splitsing !== false;
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: T, name: "Tuinvuur", source: "google-ads", external_id: "9990071218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, type: string, start: string, budget: number, extra: Record<string, unknown> = {}) => ({
    client_id: T, campaign_id: naam, campaign_name: naam, campaign_type: type, bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 4, bidding_target_bron: "campagne", budget_amount: budget,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: `${start} 09:00:00`, experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: type === "PERFORMANCE_MAX" ? "888" : null, ...extra,
  });
  sb.seed("ads_campaign_metadata", [
    meta(BETON, "SEARCH", "2026-10-19", 100), meta(VM, "SEARCH", "2016-06-14", 170), meta(MERK, "SEARCH", "2016-06-20", 45, review ? { budget_explicitly_shared: true } : {}),
    meta(HEROP, "SEARCH", "2020-03-01", 40), meta(PM, "PERFORMANCE_MAX", "2024-01-01", 300),
    ...(review ? [meta(SPL, "SEARCH", "2025-03-14", 55)] : []),
    ...(metSplitsing ? [meta(SPL_HB, "SEARCH", "2026-12-03", 90), meta(SPL_BK, "SEARCH", "2026-12-03", 35)] : []),
  ]);
  const kosten: Record<string, (m: string) => number> = {
    [BETON]: (m) => (m >= "2026-10-01" ? 3000 : 0), [VM]: () => 2000, [MERK]: () => 300, [HEROP]: (m) => (m >= "2026-06-01" ? 200 : 0), [PM]: () => 6000,
    ...(review ? { [SPL]: () => 6000 } : {}),
  };
  const type = (c: string) => (c === PM ? "PERFORMANCE_MAX" : "SEARCH");
  const hist = MAANDEN.flatMap((m) => Object.entries(kosten).filter(([, f]) => f(m) > 0).map(([c, f]) => ({ client_id: T, month: m, campaign_id: c, campaign_name: c, campaign_type: type(c), cost: f(m), conversions: f(m) / 100, conversions_value: f(m) * 5 })));
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: T, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: r.reduce((t, h) => t + h.conversions, 0), conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  // Aankoop in de kolom; de GA4-aankoop secundair: normaal ~65% van de aankopen, in november 50%.
  sb.seed("ads_conversion_actions", [
    { client_id: T, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null },
    { client_id: T, origin: "WEBSITE", conversion_action_id: "g", name: "Tuinvuur (web) purchase", category: "PURCHASE", status: "ENABLED", type: "GOOGLE_ANALYTICS_4_PURCHASE", ga4_event_name: "purchase", primary_for_goal: false, include_in_conversions_metric: false, last_request_at: null },
  ]);
  sb.seed("ads_conversion_action_monthly", hist.flatMap((h) => [
    { client_id: T, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions },
    { client_id: T, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "g", conversion_action_name: "Tuinvuur (web) purchase", conversions: 0, conversions_value: 0, all_conversions: h.conversions * (h.month === NOV ? 0.5 : 0.65) },
  ]));
  // De feed: het merk Vuurmerk (Search en PMax verkopen het).
  sb.seed("ads_shopping_products", Array.from({ length: 6 }, (_, i) => ({ client_id: T, item_id: `v-${i}`, title: `Vuurmerk Gas Vuurtafel ${i}`, brand: "Vuurmerk", price: 1500, availability: "IN_STOCK", status: "ELIGIBLE", issues: null, issue_severity: null })));
  // Zoekwoorden: Beton alleen broad, de merkcampagne vrijwel alleen broad, Vuurmerk exact.
  const kw = (c: string, n: number, mt: string, pre: string) => Array.from({ length: n }, (_, i) => ({ client_id: T, campaign_name: c, ad_group_id: `${c}-g`, ad_group_name: "Groep", keyword_id: `${c}-${mt}-${i}`, keyword_text: `${pre} ${i}`, match_type: mt, campaign_status: "ENABLED", ad_group_status: "ENABLED", status: "ENABLED", quality_score: 7, primary_status_reasons: null }));
  const merkBreed = o.merkBreed ?? 5;
  sb.seed("ads_keyword_inventaris", [...kw(BETON, 10, "BROAD", "beton vuurtafel"), ...kw(MERK, merkBreed, "BROAD", "tuinvuur"), ...kw(MERK, merkBreed === 5 ? 1 : 10 - merkBreed, "EXACT", "tuinvuur winkel"), ...kw(VM, 2, "EXACT", "vuurmerk tafel")]);
  sb.seed("ads_keyword_performance_monthly", [{ id: 1, client_id: T, month: NOV, keyword_text: "beton vuurtafel 0", campaign_name: BETON, ad_group_name: "Groep", match_type: "BROAD", impressions: 1000, clicks: 100, cost: 3000, conversions: 30, quality_score: 7 }]);
  sb.seed("ads_search_terms_monthly", [
    { search_term: "vuurmerk tafel", campaign_name: BETON, cost: 400, conversions: 2, conversions_value: 1000 },
    { search_term: "vuurmerk gas tafel", campaign_name: BETON, cost: 300, conversions: 1, conversions_value: 500 },
    { search_term: "beton vuurtafel", campaign_name: BETON, cost: 2000, conversions: 20, conversions_value: 10000 },
    { search_term: "vuurmerk tafel", campaign_name: VM, cost: 350, conversions: 3, conversions_value: 1500 },
    { search_term: "tuinvuur", campaign_name: MERK, cost: 100, conversions: 3, conversions_value: 1500 },
    // Review: een tikfout van het merk in de brede campagne.
    ...(review ? [{ search_term: "vuurmrek tafel", campaign_name: BETON, cost: 250, conversions: 1, conversions_value: 500 }] : []),
  ].map((r, i) => ({ id: i + 1, client_id: T, month: NOV, clicks: 10, ctr: 0.1, conversion_rate: 0.1, ...r })));
  sb.seed("ads_pmax_search_terms_monthly", [
    { search_term: "beton vuurtafel", campaign_name: PM, cost: 900, conversions: 8, conversions_value: 7200 },
    { search_term: "gas vuurtafel", campaign_name: PM, cost: 500, conversions: 3, conversions_value: 2500 },
  ].map((r) => ({ client_id: T, month: NOV, ...r })));
  sb.seed("ads_negative_keywords", [BETON, VM, MERK, HEROP, ...(review ? [SPL] : [])].map((c, i) => ({ client_id: T, level: "campaign", campaign_name: c, ad_group_name: "", list_name: "", match_type: "PHRASE", keyword_text: `gratis ${i}` })));
  // Budget van de Vuurmerk-campagne: heen en weer, met een stap die niet in de geschiedenis staat.
  const bud = (campagne: string, datum: string, oud: number, nieuw: number) => ({ client_id: T, id: `${campagne}-${datum}`, campaign_name: campagne, change_datetime: `${datum}T10:00:00Z`, resource_type: "CAMPAIGN_BUDGET", change_type: "UPDATE", client_type: "GOOGLE_ADS_WEB_CLIENT", old_value: JSON.stringify({ campaignBudget: { amountMicros: String(oud * 1e6) } }), new_value: JSON.stringify({ campaignBudget: { amountMicros: String(nieuw * 1e6) } }) });
  sb.seed("ads_campaign_impression_share", [
    ...[BETON, VM, MERK].map((c) => ({ client_id: T, month: NOV, campaign_name: c, campaign_type: "SEARCH", search_impression_share: 0.6, search_budget_lost_is: 0.05, search_rank_lost_is: 0.35, budget_utilization: 0.9 })),
    ...(review ? [{ client_id: T, month: NOV, campaign_name: SPL, campaign_type: "SEARCH", search_impression_share: 0.3, search_budget_lost_is: 0.6, search_rank_lost_is: 0.1, budget_utilization: 1 }] : []),
  ]);
  sb.seed("ads_change_history", [
    bud(VM, "2026-11-24", 110, 340), bud(VM, "2026-12-01", 340, 140), bud(VM, "2026-12-05", 140, 340), bud(VM, "2026-12-12", 140, 170),
    ...(review ? [bud(SPL, "2026-12-03", 300, 55)] : []),
  ]);
  const run = await runSecondOpinionAudit(sb as never, T, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return (id: number) => run.rows.find((r) => r.templateId === id)!;
}

async function blokTuinvuur() {
  console.log("7. De audit op een verzonnen Search + PMax-webshop");
  const r = await tuinvuur();
  const r13 = r(13), r27 = r(27), r40 = r(40), r12 = r(12), r44 = r(44);
  check("T1 #13: geen 'zo is broad match bedoeld' als de brede campagne de termen van een andere campagne koopt, met beide bedragen", !/zo is broad match bedoeld/.test(r13.comments) && /Zoek \| Beton gaf €700 uit aan 2 termen met 'vuurmerk'/.test(r13.comments) && /tegen €350 in Zoek \| Vuurmerk Tafels zelf/.test(r13.comments), `${r13.score}: ${r13.comments}`);
  check("T2 #13 meldt de brede merkzoekwoorden in de merkcampagne", /In de merkcampagne Zoek \| Merk \(5 van 6 zoekwoorden op broad\)/.test(r13.comments), r13.comments);
  check("T3 #27 noemt dezelfde zoektermen in Search en PMax met kosten en ROAS aan beide kanten", /Dezelfde zoektermen in Search en in PMax/.test(r27.comments) && /in Search €2\.000/.test(r27.comments) && /in PMax €900/.test(r27.comments), `${r27.score}: ${r27.comments}`);
  check("T4 #40 telt een campagne van 2020 die weer kosten kreeg als heropgestart, niet als nieuw", /1 heropgestart \(eerder aangemaakt: Zoek \| Oude Actie, start 2020\)/.test(r40.comments), r40.comments);
  check("T5 #12 meldt het heen en weer schuiven en de stap die niet in de geschiedenis staat", /Budgetten gaan heen en weer/.test(r12.comments) && /ontbreekt een stap/.test(r12.comments) && /bijvoorbeeld via Editor/.test(r12.comments) && !/Budget al verlaagd/.test(r12.comments), `${r12.score}: ${r12.comments}`);
  check("T6 #44 legt de GA4-verhouding tegen de eigen norm (toeschrijving, niet 'ziet maar' en geen 'bovengrens')", /tegen normaal ~65%/.test(r44.comments) && /toeschrijving/.test(r44.comments) && !/als bovengrens/.test(r44.comments), r44.comments);
}

// ── 8. #31: de Catch-opzet voor en na ──

const C = "gads-9990081218";
const SH = "Shopping | Alles";
const CA = "Shopping | Catch generiek";

/** Een Shopping-account met een Catch-campagne vanaf oktober; `naKosten` en `naWaarde`: de Shopping-cijfers per maand erna. */
async function catchAccount(naKosten: number, naWaarde: number) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: C, name: "Bankwerk", source: "google-ads", external_id: "9990081218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, prio: number, start: string) => ({
    client_id: C, campaign_id: naam, campaign_name: naam, campaign_type: "SHOPPING", bidding_strategy: "MANUAL_CPC", bidding_strategy_target: 0, bidding_target_bron: "geen", budget_amount: 100,
    serving_status: "SERVING", primary_status: "ELIGIBLE", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: `${start} 00:00:00`, experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: "55", shopping_priority: prio,
  });
  sb.seed("ads_campaign_metadata", [meta(SH, 0, "2024-01-01"), meta(CA, 2, "2026-10-01")]);
  const hist = MAANDEN.flatMap((m) => [
    { client_id: C, month: m, campaign_id: SH, campaign_name: SH, campaign_type: "SHOPPING", cost: m >= "2026-10-01" ? naKosten : 6000, conversions: 30, conversions_value: m >= "2026-10-01" ? naWaarde : 15000 },
    ...(m >= "2026-10-01" ? [{ client_id: C, month: m, campaign_id: CA, campaign_name: CA, campaign_type: "SHOPPING", cost: 2, conversions: 0, conversions_value: 0 }] : []),
  ]);
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: C, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: 30, conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  sb.seed("ads_conversion_actions", [{ client_id: C, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: null }]);
  sb.seed("ads_conversion_action_monthly", hist.filter((h) => h.conversions > 0).map((h) => ({ client_id: C, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions })));
  sb.seed("ads_campaign_impression_share", [
    { client_id: C, month: NOV, campaign_name: SH, search_budget_lost_is: 0, search_rank_lost_is: 0.2, daily_budget: 100 },
    { client_id: C, month: NOV, campaign_name: CA, search_budget_lost_is: 0, search_rank_lost_is: 0.9, daily_budget: 10 },
  ]);
  sb.seed("ads_network_performance_monthly", [
    { client_id: C, month: NOV, campaign_name: CA, network_type: "SEARCH", impressions: 900, clicks: 60, cost: 2, conversions: 0 },
    { client_id: C, month: NOV, campaign_name: SH, network_type: "SEARCH", impressions: 90000, clicks: 3000, cost: naKosten, conversions: 30 },
  ]);
  const run = await runSecondOpinionAudit(sb as never, C, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return run.rows.find((r) => r.templateId === 31)!;
}

async function blokCatch() {
  console.log("8. #31: de Catch-opzet voor en na");
  const snijdt = await catchAccount(3000, 15000);
  check("C1 kosten gehalveerd en verkoopwaarde gelijk: 'snijdt verspilling', geen kaal 'verhoog het bod'", /De opzet lijkt verspilling te snijden/.test(snijdt.comments) && /-50%/.test(snijdt.comments) && !/verhoog het bod/i.test(snijdt.comments) && snijdt.score !== "Goed", `${snijdt.score}: ${snijdt.comments}`);
  const kost = await catchAccount(3000, 7000);
  check("C2 TEGENVOORBEELD: daalt de verkoopwaarde mee, dan het bedrag per maand en wel 'verhoog het Catch-bod'", /De verkoopwaarde daalde mee/.test(kost.comments) && /Verhoog het Catch-bod/.test(kost.comments), `${kost.score}: ${kost.comments}`);
}

// ── 10. Review 18 december 2026 op Tuinvuur: splitsing, gedeeld budget, kans met voorbehoud, tikfout, brede merkdrempel ──

async function blokReviewTuinvuur() {
  console.log("10. Review: #12 splitsing en kans, #13 tikfout en drempel");
  const r = await tuinvuur({ review: true });
  const r12 = r(12), r13 = r(13);
  check("T7 een verlaging die een splitsing is, staat niet als 'budget al verlaagd' (de groep samen ligt niet onder de besteding)", !/Budget al verlaagd[^.]*ZK - Merk Edities \[TOF\] 2025/.test(r12.comments) && /niet zomaar verlaagd/.test(r12.comments), r12.comments);
  check("T8 de kans uit meer budget noemt hoeveel keer de besteding van nu het is (voorbehoud ook op pagina 1)", !!r12.kans && /2,5 keer de besteding van nu/.test(r12.kans.actie), JSON.stringify(r12.kans));
  check("T9 een gedeeld budget telt niet dubbel in het totaal, en dat staat erbij", /zonder de 1 campagne\(s\) op een gedeeld budget/.test(r12.comments), r12.comments);
  check("T10 #13 telt de tikfout van het merk mee in de brede campagne ('vuurmrek')", /Zoek \| Beton gaf €950 uit aan 3 termen met 'vuurmerk'/.test(r13.comments), r13.comments);
  // TEGENVOORBEELD: zonder de nieuwe campagnes is dezelfde verlaging gewoon een verlaging.
  const t = await tuinvuur({ review: true, splitsing: false, merkBreed: 1 });
  const t12 = t(12), t13 = t(13);
  check("T11 TEGENVOORBEELD: zonder splitsing blijft het 'budget al verlaagd', zonder kans", /Budget al verlaagd, geen advies om te verhogen: ZK - Merk Edities \[TOF\] 2025/.test(t12.comments) && !/niet zomaar verlaagd/.test(t12.comments), t12.comments);
  check("T12 TEGENVOORBEELD (review): één brede kop in een merkcampagne van tien zoekwoorden is geen bevinding", !/In de merkcampagne/.test(t13.comments), t13.comments);
}

// ── 11. #42 en #36: één bedrag per plaatsing, alleen de venstermaand, alleen campagnes die nog aan staan ──

const S = "gads-9990091218";
const PA_S = "PMax | Alles";
const SM = "Steenmerk - PMax - Feed Only";
const TG = "Tegelmerk - PMax - Feed Only";
const TG2 = "Tegelmerk - PMax - Feed Only (NL) - doel 6";
const DG = "DG | Actief";
const DGO = "DG | Oud";

/** Een verzonnen webshop met PMax, Demand Gen, twee gestopte PMax-campagnes (één met opvolger) en hele merken die nergens staan. */
async function steenhof(o: { veelProducten: boolean }) {
  const sb = new FakeSupabase();
  sb.seed("accounts", [{ client_id: S, name: "Steenhof", source: "google-ads", external_id: "9990091218", agency_id: null, currency: "EUR" }]);
  const meta = (naam: string, type: string, start: string, budget: number, aan = true) => ({
    client_id: S, campaign_id: naam, campaign_name: naam, campaign_type: type, bidding_strategy: "MAXIMIZE_CONVERSION_VALUE", bidding_strategy_target: 4, bidding_target_bron: "campagne", budget_amount: budget,
    serving_status: aan ? "SERVING" : "NIET_INGESCHAKELD", primary_status: aan ? "ELIGIBLE" : "NIET_INGESCHAKELD", primary_status_reasons: null, geo_target_positive: "PRESENCE", geo_target_negative: "PRESENCE",
    start_date_time: `${start} 08:30:00`, experiment_type: "BASE", updated_at: "2026-12-18T07:10:00Z", shopping_merchant_id: type === "PERFORMANCE_MAX" ? "999" : null,
  });
  sb.seed("ads_campaign_metadata", [
    meta(PA_S, "PERFORMANCE_MAX", "2024-02-01", 200), meta(SM, "PERFORMANCE_MAX", "2025-05-01", 20, false), meta(TG, "PERFORMANCE_MAX", "2025-05-01", 20, false),
    meta(TG2, "PERFORMANCE_MAX", "2026-12-01", 20), meta(DG, "DEMAND_GEN", "2025-01-01", 10), meta(DGO, "DEMAND_GEN", "2025-01-01", 10, false),
  ]);
  const rij = (m: string, c: string, type: string, cost: number, conversions: number, value: number) => ({ client_id: S, month: m, campaign_id: c, campaign_name: c, campaign_type: type, cost, conversions, conversions_value: value });
  const hist = MAANDEN.flatMap((m) => [
    rij(m, PA_S, "PERFORMANCE_MAX", 5000, 100, 20000),
    ...(m >= "2026-06-01" ? [rij(m, SM, "PERFORMANCE_MAX", 500, 10, 4000), rij(m, TG, "PERFORMANCE_MAX", 400, 8, 3000)] : []),
    rij(m, DG, "DEMAND_GEN", 300, 10, 2000), rij(m, DGO, "DEMAND_GEN", 200, 0, 0),
  ]);
  sb.seed("ads_campaign_monthly", hist);
  sb.seed("ads_account_monthly", MAANDEN.map((m) => { const r = hist.filter((h) => h.month === m); return { client_id: S, month: m, cost: r.reduce((t, h) => t + h.cost, 0), conversions: r.reduce((t, h) => t + h.conversions, 0), conversions_value: r.reduce((t, h) => t + h.conversions_value, 0) }; }));
  sb.seed("ads_conversion_actions", [{ client_id: S, origin: "WEBSITE", conversion_action_id: "a", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", ga4_event_name: null, primary_for_goal: true, include_in_conversions_metric: true, last_request_at: "2026-12-17 10:00:00" }]);
  sb.seed("ads_conversion_action_monthly", hist.filter((h) => h.conversions > 0).map((h) => ({ client_id: S, month: h.month, campaign_id: h.campaign_name, campaign_name: h.campaign_name, conversion_action_id: "a", conversion_action_name: "Aankoop", conversions: h.conversions, conversions_value: h.conversions_value, all_conversions: h.conversions })));
  // De feed: Steenmerk en Grindmerk staan helemaal nergens (op voorraad), Tegelmerk en Huismerk wel.
  const prod = (merk: string, n: number, nergens: boolean) => Array.from({ length: n }, (_, i) => ({ client_id: S, item_id: `${merk}-${i}`, title: `${merk} Tuintegel ${i}`, brand: merk, price: 40, availability: "IN_STOCK", status: nergens ? "NOT_ELIGIBLE" : "ELIGIBLE", issues: nergens ? "not_eligible_in_any_campaign" : null, issue_severity: null }));
  sb.seed("ads_shopping_products", [...prod("Steenmerk", 30, true), ...prod("Grindmerk", 20, true), ...prod("Tegelmerk", 10, false), ...prod("Huismerk", 10, false)]);
  // Producten met kosten in november: weinig (dan is de waarde per product hoog en bindt het plafond) of veel.
  const aantal = o.veelProducten ? 200 : 10;
  sb.seed("ads_product_performance_monthly", Array.from({ length: aantal }, (_, i) => ({ id: i + 1, client_id: S, month: NOV, campaign_name: PA_S, campaign_type: "PERFORMANCE_MAX", product_id: `p-${i}`, product_title: `Product ${i}`, cost: 20, conversions: 0.5, conversions_value: 100, impressions: 500, clicks: 10 })));
  // Plaatsingen (drie maanden): mail.portaal.example noemt #36 al; spelletjes.xyz alleen in november op de lopende campagne;
  // puzzelspel.top op de gestopte campagne; weerapp.example alleen in september; nieuws.example met conversies.
  const SEP = "2026-09-01", OKT = "2026-10-01";
  sb.seed("ads_video_placements", ([
    [SEP, DG, "mail.portaal.example", 50, 0], [OKT, DG, "mail.portaal.example", 50, 0], [NOV, DG, "mail.portaal.example", 40, 0],
    [NOV, DG, "spelletjes.xyz", 15, 0], [NOV, DGO, "puzzelspel.top", 30, 0], [SEP, DG, "weerapp.example", 60, 0], [NOV, DG, "nieuws.example", 200, 2],
  ] as Array<[string, string, string, number, number]>).map(([month, campaign_name, placement, cost, conversions], i) => ({ id: i + 1, client_id: S, month, campaign_name, placement, display_name: placement, cost, conversions })));
  const run = await runSecondOpinionAudit(sb as never, S, "full", undefined, { vandaag: VANDAAG, koppeling: null, website: null });
  return (id: number) => run.rows.find((r) => r.templateId === id)!;
}

async function blokPlaatsingen() {
  console.log("11. #42 en #36: het bedrag van de rommelplaatsingen");
  const r = await steenhof({ veelProducten: true });
  const r36 = r(36), r42 = r(42);
  check("G1 #42 telt alleen de venstermaand op een campagne die nog aan staat, zonder wat #36 al noemt (15, niet de 245 over drie maanden)", r42.geldwaarde === 15, `${r42.geldwaarde}: ${r42.comments}`);
  check("G2 #42 zegt welk deel niet meetelt (gestopte campagne of al bij #36)", /telt niet mee/.test(r42.comments), r42.comments);
  check("G3 TEGENVOORBEELD (vorige ronde): #36 houdt zijn eigen bedrag voor de plaatsing zonder conversie (40 in november)", r36.geldwaarde === 40, `${r36.geldwaarde}: ${r36.comments}`);
}

// ── 12. #29 en #40: geen dubbele kans, geen bandbreedte uit het plafond, geen "zet weer aan" bij een opvolger ──

async function blokKansen() {
  console.log("12. #29 en #40: kansen zonder dubbeltelling");
  const r = await steenhof({ veelProducten: true });
  const r29 = r(29), r40 = r(40);
  check("K5 #40 geeft de kans voor de gestopte campagne zonder opvolger, niet voor die met een lopende opvolger", !!r40.kans && /Steenmerk - PMax - Feed Only/.test(r40.kans.actie) && !/Tegelmerk/.test(r40.kans.actie) && /opgevolgd door Tegelmerk - PMax - Feed Only \(NL\) - doel 6/.test(r40.comments), `${JSON.stringify(r40.kans)} ${r40.comments}`);
  check("K6 #29 telt het merk van die gestopte campagne niet nog eens (dezelfde kans als #40)", !!r29.kans && !/steenmerk/.test(r29.kans.actie) && /grindmerk/.test(r29.kans.actie) && /steenmerk telt niet mee/.test(r29.comments), `${JSON.stringify(r29.kans)} ${r29.comments}`);
  const p = await steenhof({ veelProducten: false });
  const p29 = p(29);
  check("K7 TEGENVOORBEELD (review): als de rekenregel boven het plafond komt, geen bandbreedte maar een kans zonder bedrag", !p29.kans && /Kans zonder bedrag/.test(p29.comments), `${JSON.stringify(p29.kans)} ${p29.comments}`);
}

async function main() {
  for (const blok of [blokPins, blokMerk, blokHerkomst, blokLijsten, blokTop5, blokAudit, blokTuinvuur, blokCatch, blokReviewAudit, blokReviewTuinvuur, blokPlaatsingen, blokKansen]) {
    try { await blok(); } catch (e) { failed++; console.log(`  FAIL  ${blok.name} gooide: ${e instanceof Error ? e.message : String(e)}`); }
  }
  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}
main();
