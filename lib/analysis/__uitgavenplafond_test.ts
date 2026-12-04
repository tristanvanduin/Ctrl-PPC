// Het uitgavenplafond, puur getest.
//
// De vijf keuzes uit de kop van uitgavenplafond.ts staan hier één voor één vastgelegd, want het
// zijn precies de plekken waar een plafond stilzwijgend niet doet wat je denkt: hij laat er nog
// eentje door, of hij telt een onbekende prijs als nul en meldt dat je ruim zit.

import { DATABELEIDEN, NIVEAUS, MODEL_REGISTRATIE, niveauKeten } from "./model-registratie";
import { MODEL_PRICES, USD_PER_EUR, computeCallCost } from "./o2-targets-cost";
import {
  beoordeelPlafond, leesPlafond, maandStart, resetDatum, schatNiveauKosten, schatSopRunKosten,
  WAARSCHUWINGSGRENS, PLAFOND_ENV, leesMaandverbruik,
} from "./uitgavenplafond";

let passed = 0;
let failed = 0;
function check(name: string, ok: boolean, detail = "") {
  if (ok) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

console.log("leesPlafond");
check("afwezig is geen plafond", leesPlafond({}) === null);
check("leeg is geen plafond", leesPlafond({ [PLAFOND_ENV]: "  " }) === null);
check("onleesbaar is geen plafond, geen nul", leesPlafond({ [PLAFOND_ENV]: "vijftig" }) === null);
check("nul is geen plafond", leesPlafond({ [PLAFOND_ENV]: "0" }) === null);
check("negatief is geen plafond", leesPlafond({ [PLAFOND_ENV]: "-10" }) === null);
check("een bedrag komt door", leesPlafond({ [PLAFOND_ENV]: "50" }) === 50);
check("een komma leest als decimaalteken", leesPlafond({ [PLAFOND_ENV]: "12,50" }) === 12.5);

console.log("\nbeoordeelPlafond");
const basis = { besteed: 0, onbekend: 0, schatting: 0 };

check(
  "zonder plafond blokkeert niets",
  beoordeelPlafond({ ...basis, plafond: null, besteed: 999 }).toestand === "geen_plafond"
);

// KEUZE 1: de schatting telt mee. Zonder dat zou dit "ruim" heten en er daarna overheen gaan.
const netOnder = beoordeelPlafond({ plafond: 10, besteed: 9.5, onbekend: 0, schatting: 1 });
check("besteed + schatting bepaalt het oordeel", netOnder.toestand === "over", netOnder.toestand);
check("het tekort is het bedrag boven de grens", netOnder.toestand === "over" && netOnder.tekort === 0.5,
  netOnder.toestand === "over" ? String(netOnder.tekort) : "");
check(
  "zonder de schatting was ditzelfde geval nog ruim -- dat is precies het gat",
  beoordeelPlafond({ plafond: 10, besteed: 9.5, onbekend: 0, schatting: 0 }).toestand === "bijna"
);

// KEUZE 4: waarschuwen is niet blokkeren.
const bijna = beoordeelPlafond({ plafond: 100, besteed: 85, onbekend: 0, schatting: 0 });
check("op 85% waarschuwt hij", bijna.toestand === "bijna", bijna.toestand);
check("waarschuwen blokkeert niet", bijna.blokkeert === false);
check("de resterende ruimte staat erbij", bijna.toestand === "bijna" && bijna.resterend === 15);
check(
  "precies op de grens waarschuwt hij al",
  beoordeelPlafond({ plafond: 100, besteed: WAARSCHUWINGSGRENS * 100, onbekend: 0, schatting: 0 }).toestand === "bijna"
);
check(
  "net eronder is ruim",
  beoordeelPlafond({ plafond: 100, besteed: WAARSCHUWINGSGRENS * 100 - 0.01, onbekend: 0, schatting: 0 }).toestand === "ruim"
);

// Precies op het plafond is nog niet erover: een grens van € 50 laat € 50 toe.
check(
  "precies op het plafond blokkeert niet",
  beoordeelPlafond({ plafond: 50, besteed: 50, onbekend: 0, schatting: 0 }).blokkeert === false
);
check(
  "één cent erboven blokkeert wel",
  beoordeelPlafond({ plafond: 50, besteed: 50.01, onbekend: 0, schatting: 0 }).blokkeert === true
);

// KEUZE 2: onbekende prijzen maken het totaal een ondergrens, en dat moet in de tekst staan.
const metOnbekend = beoordeelPlafond({ plafond: 100, besteed: 85, onbekend: 3, schatting: 0 });
check(
  "het voorbehoud staat in de waarschuwing",
  metOnbekend.toestand === "bijna" && /geen bekende modelprijs/.test(metOnbekend.tekst),
  metOnbekend.toestand === "bijna" ? metOnbekend.tekst : ""
);
check(
  "het voorbehoud noemt het aantal",
  metOnbekend.toestand === "bijna" && metOnbekend.tekst.includes("3 calls"),
  metOnbekend.toestand === "bijna" ? metOnbekend.tekst : ""
);
check(
  "één call is enkelvoud",
  /1 call heeft/.test((beoordeelPlafond({ plafond: 100, besteed: 85, onbekend: 1, schatting: 0 }) as { tekst: string }).tekst)
);
check(
  "zonder onbekende calls geen voorbehoud",
  bijna.toestand === "bijna" && !/modelprijs/.test(bijna.tekst)
);
const overMetOnbekend = beoordeelPlafond({ plafond: 10, besteed: 20, onbekend: 2, schatting: 0 });
check(
  "ook de blokkade draagt het voorbehoud",
  overMetOnbekend.toestand === "over" && /modelprijs/.test(overMetOnbekend.tekst)
);

// De blokkadetekst moet zeggen wanneer het weer mag en hoe je het kunt verhogen; zonder dat is
// een blokkade een muur zonder deur.
const over = beoordeelPlafond({ plafond: 10, besteed: 20, onbekend: 0, schatting: 0 });
check("de blokkade noemt de resetdatum", over.toestand === "over" && over.tekst.includes(resetDatum()));
check("de blokkade noemt de instelling", over.toestand === "over" && over.tekst.includes(PLAFOND_ENV));
check("de blokkade noemt het plafondbedrag", over.toestand === "over" && over.tekst.includes("10,00"));

// Negatieve invoer mag het oordeel niet omdraaien.
check(
  "een negatief bestede bedrag telt als nul",
  beoordeelPlafond({ plafond: 10, besteed: -100, onbekend: 0, schatting: 0 }).toestand === "ruim"
);

console.log("\nmaandStart en resetDatum");
check("maandStart is de eerste van de maand in UTC",
  maandStart(new Date("2026-08-05T13:45:00Z")) === "2026-08-01T00:00:00.000Z",
  maandStart(new Date("2026-08-05T13:45:00Z")));
check("resetDatum is de eerste van de volgende maand",
  resetDatum(new Date("2026-08-05T13:45:00Z")) === "2026-09-01",
  resetDatum(new Date("2026-08-05T13:45:00Z")));
check("over de jaargrens heen klopt hij ook",
  resetDatum(new Date("2026-12-20T00:00:00Z")) === "2027-01-01",
  resetDatum(new Date("2026-12-20T00:00:00Z")));

// De query wordt hier nagebootst, want het punt is nét welke filters erop komen te staan: met
// twee bureaus in dezelfde tabel betaalt het ene het plafond van het andere op als agency_id
// ontbreekt, en dat is de eerste dag dat er een tweede klant is -- geen randgeval.
function nepClient(rijen: Array<{ cost_eur: number | null; agency_id: string | null; cost_usd?: number | null }>, opties: { fout?: string; zonder113?: boolean } = {}) {
  const gebruikt: string[] = [];
  // Doet wat PostgREST doet: hooguit `.range()` rijen per verzoek, in de volgorde van `.order()`.
  // Zonder range levert hij ALLES -- de oude fake deed dat ook, en daardoor zag geen test dat de
  // echte database na 1000 rijen ophoudt.
  let kolommen = "";
  const bouw = (filter: (r: (typeof rijen)[number]) => boolean, van = 0, tot = Infinity) => ({
    gte(_kolom: string, _waarde: string) { gebruikt.push("gte:created_at"); return this; },
    eq(kolom: string, waarde: string) {
      gebruikt.push(`eq:${kolom}`);
      return bouw((r) => filter(r) && (r as Record<string, unknown>)[kolom] === waarde, van, tot);
    },
    order(kolom: string) { gebruikt.push(`order:${kolom}`); return bouw(filter, van, tot); },
    range(a: number, b: number) { gebruikt.push(`range:${a}-${b}`); return bouw(filter, a, Math.min(b, a + 999)); },
    then(res: (v: { data: unknown; error: { message: string } | null }) => void) {
      if (opties.fout) { res({ data: null, error: { message: opties.fout } }); return; }
      if (opties.zonder113 && kolommen.includes("cost_usd")) { res({ data: null, error: { message: "column llm_usage.cost_usd does not exist" } }); return; }
      const alle = rijen.filter(filter).map((r) => (kolommen.includes("cost_usd") ? { cost_eur: r.cost_eur, cost_usd: r.cost_usd ?? null } : { cost_eur: r.cost_eur }));
      res({ data: alle.slice(van, Math.min(tot, van + 999) + 1), error: null });
    },
  });
  return { from: () => ({ select: (k: string) => { kolommen = k; gebruikt.push(`select:${k}`); return bouw(() => true); } }), gebruikt };
}

const rijen = [
  { cost_eur: 10, agency_id: "bureau-a" },
  { cost_eur: 5, agency_id: "bureau-a" },
  { cost_eur: 40, agency_id: "bureau-b" },
  { cost_eur: null, agency_id: "bureau-a" },
];

console.log("\nschatNiveauKosten");
for (const beleid of DATABELEIDEN) {
  for (const niveau of NIVEAUS) {
    check(`${beleid}/${niveau}: een bedrag`, schatNiveauKosten(niveau, 30000, 1000, beleid) > 0);
  }
  check(`${beleid}: zwaar schat hoger dan licht`, schatNiveauKosten("zwaar", 30000, 1000, beleid) > schatNiveauKosten("licht", 30000, 1000, beleid));
}
{
  // Het duurste van hoofd en terugval telt: valt het hoofdmodel uit, dan betaalt de terugval.
  const [hoofd, terugval] = niveauKeten("midden", "strikt");
  const duurste = Math.max(
    computeCallCost(hoofd.model, 1_000_000, 1_000_000, MODEL_PRICES) ?? 0,
    computeCallCost(terugval.model, 1_000_000, 1_000_000, MODEL_PRICES) ?? 0,
  );
  check("de schatting is het duurste van hoofd en terugval", schatNiveauKosten("midden", 1_000_000, 1_000_000, "strikt") === duurste);
}
{
  // De oude tabel rekende het middenmodel onder safety_retention tegen zijn flex-prijs ($0,38/$1,88)
  // terwijl de aanroep geen serviceniveau kiest en dus de standaardprijs betaalt ($0,75/$3,75).
  const midden = MODEL_REGISTRATIE.safety_retention.midden.hoofd.model;
  const p = MODEL_PRICES[midden];
  check("het middenmodel onder safety_retention staat op de standaardprijs, niet flex",
    Math.abs(p.inputPer1M - 0.75 / USD_PER_EUR) < 0.001 && Math.abs(p.outputPer1M - 3.75 / USD_PER_EUR) < 0.001, JSON.stringify(p));
}

async function main() {
  console.log("\nleesMaandverbruik per bureau");
  const alles = await leesMaandverbruik(nepClient(rijen) as never);
  check("zonder bureau telt hij platformbreed", alles.besteed === 55, JSON.stringify(alles));
  check("en telt de prijsloze call als onbekend", alles.onbekend === 1, String(alles.onbekend));

  const client = nepClient(rijen);
  const perBureau = await leesMaandverbruik(client as never, new Date(), "bureau-a");
  check("met bureau telt hij alleen dat bureau", perBureau.besteed === 15, JSON.stringify(perBureau));
  check("het bureaufilter staat echt op de query", client.gebruikt.includes("eq:agency_id"), client.gebruikt.join(","));
  check(
    "bureau-b betaalt niet mee aan het plafond van bureau-a",
    (await leesMaandverbruik(nepClient(rijen) as never, new Date(), "bureau-b")).besteed === 40
  );

  // Voorbij de PostgREST-cap: 2500 calls van EUR 0,01 in één maand. De oude query las er 1000 en
  // telde EUR 10 in plaats van EUR 25 -- het plafond blokkeerde dan anderhalve keer te laat.
  const veel = Array.from({ length: 2500 }, () => ({ cost_eur: 0.01, agency_id: "bureau-a" }));
  const groot = nepClient(veel);
  const somGroot = await leesMaandverbruik(groot as never, new Date(), "bureau-a");
  check("voorbij 1000 rijen telt hij alles", Math.abs(somGroot.besteed - 25) < 1e-6, JSON.stringify(somGroot));
  check("en pagineert hij in drie verzoeken", groot.gebruikt.filter((g) => g.startsWith("range:")).length === 3, groot.gebruikt.join(","));
  check("op een vaste volgorde", groot.gebruikt.includes("order:id"));
  // cost_eur staat in de database op vier decimalen: 200 aanroepen van $0,00004 zijn daar elk 0.
  // cost_usd (migratie 113) is exact, en telt dan.
  const klein = Array.from({ length: 200 }, () => ({ cost_eur: 0, cost_usd: 0.00004, agency_id: "bureau-a" }));
  const exact = await leesMaandverbruik(nepClient(klein) as never, new Date(), "bureau-a");
  check("met migratie 113: cost_usd telt, niet de afgeronde nul", Math.abs(exact.besteed - 0.008 / USD_PER_EUR) < 1e-6, JSON.stringify(exact));
  const zonder113 = nepClient(rijen, { zonder113: true });
  const oud = await leesMaandverbruik(zonder113 as never);
  check("zonder migratie 113: terug op cost_eur, geen leesfout die het plafond uitzet", oud.besteed === 55 && zonder113.gebruikt.includes("select:cost_eur"), JSON.stringify(oud) + zonder113.gebruikt.join(","));
  const kapot = await leesMaandverbruik(nepClient(rijen, { fout: "permission denied" }) as never);
  check("een leesfout blokkeert bewust niet (0 besteed)", kapot.besteed === 0 && kapot.onbekend === 0, JSON.stringify(kapot));

  // schatSopRunKosten: de vaste run-schattingen waarmee de analyse-routes het plafond
  // VOORAF controleren. De ordening is de kern (een maandrun is het duurst) en de schatting
  // moet positief zijn -- een catalogusmodel zonder prijs zou hier stil 0 opleveren en de
  // plafondcheck de facto uitschakelen.
  const maandRun = schatSopRunKosten("monthly");
  const tweewekelijks = schatSopRunKosten("biweekly");
  const wekelijks = schatSopRunKosten("weekly");
  check("maandrun duurder dan biweekly, biweekly duurder dan weekly", maandRun > tweewekelijks && tweewekelijks > wekelijks, `${maandRun} / ${tweewekelijks} / ${wekelijks}`);
  check("de run-schatting is positief (het catalogusmodel heeft een prijs)", wekelijks > 0, String(wekelijks));

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
