// Test: de weekverdeling binnen de focusmaand op het blad (ronde 3, onderzoek stap 1; jury maandrun 11 december 2026).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__weekverdeling_test.ts
//
// 81% van de conversiewaarde van november viel in de week van 23 november, en die waarde was vrijwel één webaankoop. De
// analyse zag het niet: de weken stonden niet op het blad (geen id, de cijferpoort kende ze niet), zonder waarde, en een
// claim "in week 2026-11-23" gold als weekclaim zonder bron. Op de oude code faalt elk blok (geen niveau week, geen
// weekFeiten, geen sectie). De weken in de vorm van die maand (bedragen afgerond), de namen verzonnen.

import { bouwFeitenblad } from "./feitenblad";
import { vulVerwijzingenIn, feitenVoorStap } from "./feit-render";
import { toetsTekst } from "./cijferpoort";
import { BASIS_WEEK_MAAND, BASIS_WEEK_UIT_ACTIE, piekweek, weekenInMaand, weekNaam, weekverdelingSectie } from "./weekverdeling";
import { bevatWeekclaim, weekVanDag } from "../maand-segmenten";
import { keurMaandrapport, nabewerkMaandrapport } from "../maandrapport";
import { lfInvoer } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

const w = (week_start: string, cost: number, conversions: number, conversions_value: number) => ({ week_start, cost, conversions, conversions_value, clicks: 1000, impressions: 50000 });
const weken = [
  w("2026-10-19", 6740.76, 9.37, 107.43),
  w("2026-10-26", 5022.54, 11.79, 155.85), // loopt over 1 november: hoort niet bij november
  w("2026-11-02", 5700.38, 23.90, 418.01),
  w("2026-11-09", 5937.80, 21.41, 267.83),
  w("2026-11-16", 6006.23, 16.27, 45.40),
  w("2026-11-23", 9144.90, 18.44, 3118.16),
  w("2026-11-30", 6543.10, 8.26, 155.21), // loopt over 1 december: hoort niet bij november
];
// Per conversieactie in november (de kolom Conversies): één webaankoop met de meeste waarde.
const acties = [
  { month: "2026-11-01", campaign_id: "1", conversion_action_name: "Aankoop web", conversions: 1.06, conversions_value: 2860.19 },
  { month: "2026-11-01", campaign_id: "1", conversion_action_name: "Chat lead", conversions: 42.53, conversions_value: 850.67 },
  { month: "2026-11-01", campaign_id: "2", conversion_action_name: "Belletje", conversions: 3, conversions_value: 150 },
];

// ── Welke weken bij de maand horen ──────────────────────────────────────────
const binnen = weekenInMaand(weken, "2026-11").map((x) => x.start);
check("alleen hele weken binnen november (niet 26 oktober, niet 30 november)", binnen.join(",") === "2026-11-02,2026-11-09,2026-11-16,2026-11-23", binnen.join(","));
check("de naam van een week noemt begin en eind", weekNaam("2026-11-23") === "2026-11-23 t/m 2026-11-29");

// ── Het blad ────────────────────────────────────────────────────────────────
const blad = bouwFeitenblad(lfInvoer({ weken, conversieactieMaanden: acties }));
const wf = blad.feiten.filter((f) => f.niveau === "week");
check("het blad heeft weekfeiten met een eigen id (WK)", wf.length > 0 && wf.every((f) => /^WK\d+$/.test(f.id)), String(wf.length));
const piekNaam = weekNaam("2026-11-23");
const aandeel = wf.find((f) => f.naam === piekNaam && f.metriek === "waarde" && f.relatie === "aandeel" && f.basis === BASIS_WEEK_MAAND);
check("de week van 23 november: 80,8% van de waarde van de maand", !!aandeel && Math.abs(aandeel.waarde - (3118.16 / 3860.86) * 100) < 1e-6, JSON.stringify(aandeel));
const kosten = wf.find((f) => f.naam === piekNaam && f.metriek === "kosten" && f.relatie === "waarde");
check("en zijn kosten als bedrag", !!kosten && Math.abs(kosten.waarde - 9144.9) < 1e-6);
check("geen feiten voor de week die over het einde van de maand loopt", !wf.some((f) => f.naam === weekNaam("2026-11-30") || f.naam === weekNaam("2026-10-26")));
const vsVorige = wf.find((f) => f.naam === piekNaam && f.metriek === "kosten" && f.relatie === "verschil");
check("de verandering tegenover de week ervoor (kosten +52,3%)", !!vsVorige && Math.abs(vsVorige.waarde - (9144.9 / 6006.23 - 1) * 100) < 1e-6, JSON.stringify(vsVorige));

// ── De piekweek en wat die waarde was ───────────────────────────────────────
const piek = piekweek(weken, { kosten: 28758.1, conversies: 80.59, waarde: 3860.86, klikken: 0, vertoningen: 0 }, "2026-11", acties);
check("de piekweek is de week van 23 november", piek?.start === "2026-11-23", JSON.stringify(piek));
// De andere acties hadden samen 1.000,67 in de hele maand: van de 3.118,16 van die week komt minstens 2.117,49 uit de aankoop.
check("minstens 67,9% van die week kwam uit de webaankoop (een ondergrens uit de maandcijfers)", !!piek?.actie && piek.actie.naam === "Aankoop web" && Math.abs(piek.actie.minstensAandeel - ((3118.16 - 1000.67) / 3118.16) * 100) < 1e-6, JSON.stringify(piek?.actie));
check("geen piekweek als geen week eruit springt", piekweek([w("2026-11-02", 1, 1, 100), w("2026-11-09", 1, 1, 100), w("2026-11-16", 1, 1, 100), w("2026-11-23", 1, 1, 100)], { kosten: 4, conversies: 4, waarde: 400, klikken: 0, vertoningen: 0 }, "2026-11") === null);
check("geen actie als de waarde van de week uit meer acties kan komen", piekweek(weken, { kosten: 1, conversies: 1, waarde: 3860.86, klikken: 0, vertoningen: 0 }, "2026-11", [
  { month: "2026-11-01", conversion_action_name: "A", conversions: 10, conversions_value: 1900 },
  { month: "2026-11-01", conversion_action_name: "B", conversions: 10, conversions_value: 1900 },
])?.actie === null);
const uitActie = wf.find((f) => f.basis === `${BASIS_WEEK_UIT_ACTIE} Aankoop web`);
check("dat deel staat op het blad", !!uitActie);

// ── De sectie van stap 1 ────────────────────────────────────────────────────
const sectie = weekverdelingSectie(blad, weken, acties);
check("de sectie noemt elke hele week met ids, niet met getypte getallen", /week 2026-11-23 t\/m 2026-11-29: kosten \{WK\d+\}/.test(sectie) && !/3\.118|3118/.test(sectie), sectie);
check("de sectie noemt de piekweek en wat die waarde was", /Piekweek: week 2026-11-23/.test(sectie) && /Aankoop web/.test(sectie) && /één losse conversie/.test(sectie), sectie);
check("stap 1 krijgt de weekfeiten", feitenVoorStap(blad, 1).feiten.some((f) => f.niveau === "week"));
check("zonder weken geen sectie", weekverdelingSectie(bouwFeitenblad(lfInvoer()), [], []) === "");

// ── De cijferpoort kent de weekgetallen ─────────────────────────────────────
const zin = vulVerwijzingenIn(`In de piekweek viel {${aandeel!.id}} van de conversiewaarde.`, blad);
const uitslag = toetsTekst(zin.tekst, blad);
check("een weekgetal via zijn id gaat door de poort", uitslag.zinnen.every((z) => z.uitkomst === "goed"), `${zin.tekst} -> ${JSON.stringify(uitslag.zinnen.map((z) => z.fouten))}`);
const fout = toetsTekst("In de week van 23 november viel 88,0% van de conversiewaarde.", blad);
check("een verzonnen weekaandeel gaat niet door", fout.zinnen.some((z) => z.uitkomst !== "goed"));

// ── Een claim over een week van het account heeft nu een bron ────────────────
const weekSet = new Set(binnen);
check("'in week 2026-11-23' is geen claim zonder bron als die week op het blad staat", !bevatWeekclaim("In week 2026-11-23 viel de piek.", weekSet));
check("een andere week of een weeknummer blijft een claim zonder bron", bevatWeekclaim("In week 2026-11-30 viel de piek.", weekSet) && bevatWeekclaim("Sinds week 47 daalt het.", weekSet));
check("zonder accountweken: zoals voorheen", bevatWeekclaim("In week 2026-11-23 viel de piek."));

// ── Review ronde 3, K2: een gewone webshop met één aankoopactie en veel aankopen ─────────
{
  // De vorm van een Black Friday-week: 44% van de waarde in de week van 23 november, 15 aankopen, 43 in de maand.
  const shop = [
    w("2026-11-02", 2000, 8, 2600), w("2026-11-09", 2000, 9, 2900), w("2026-11-16", 2000, 8, 2700), w("2026-11-23", 3000, 15, 6400),
  ];
  const eenActie = [{ month: "2026-11-01", campaign_id: "1", conversion_action_name: "Aankoop web", conversions: 43, conversions_value: 14600 }];
  const totaal = { kosten: 9000, conversies: 40, waarde: 14600, klikken: 0, vertoningen: 0 };
  const p1 = piekweek(shop, totaal, "2026-11", eenActie);
  check("K2: met maar één actie met waarde geen actie-uitleg (minstens 100% zegt niets)", !!p1 && p1.actie === null, JSON.stringify(p1));
  const bladShop = bouwFeitenblad(lfInvoer({ weken: shop, conversieactieMaanden: eenActie }));
  const sectieShop = weekverdelingSectie(bladShop, shop, eenActie);
  check("K2: geen 'stuur er niet op' bij een webshop met één aankoopactie", !/stuur er niet op|handvol|losse conversie/.test(sectieShop), sectieShop);
  // Andere acties met waarde, maar de grote actie heeft veel conversies: wel de uitleg, niet de instructie.
  const metLead = [...eenActie, { month: "2026-11-01", campaign_id: "1", conversion_action_name: "Nieuwsbrief", conversions: 30, conversions_value: 300 }];
  const totaal2 = { ...totaal, waarde: 14900 };
  const p2 = piekweek(shop, totaal2, "2026-11", metLead);
  check("K2: met andere acties met waarde wel de actie-uitleg", !!p2?.actie && p2.actie.naam === "Aankoop web", JSON.stringify(p2));
  const bladLead = bouwFeitenblad(lfInvoer({ weken: shop, conversieactieMaanden: metLead }));
  const sectieLead = weekverdelingSectie(bladLead, shop, metLead);
  check("K2: 43 aankopen in de maand: geen 'stuur er niet op'", /Aankoop web/.test(sectieLead) && !/stuur er niet op/.test(sectieLead), sectieLead);
}

// ── Review ronde 3, K3: een week in gewone taal ─────────────────────────────
check("K3: 'in de week van 23 november' is een accountweek, geen claim zonder bron", !bevatWeekclaim("In de week van 23 november viel 44% van de waarde.", weekSet));
check("K3: ook met een dag midden in de week en met een jaar", !bevatWeekclaim("In de week van 25 november 2026 piekte het.", weekSet) && !bevatWeekclaim("De week van 23 t/m 29 november bracht de piek.", weekSet));
check("K3: een week in gewone taal buiten de accountweken blijft een claim", bevatWeekclaim("In de week van 30 november viel de piek.", weekSet) && bevatWeekclaim("In de week van 23 november viel de piek.", new Set(["2025-11-24"])), "");
check("K3: weekVanDag zoekt de maandag van de week", weekVanDag(25, "november", null, weekSet) === "2026-11-23" && weekVanDag(31, "november", null, weekSet) === null);
{
  const opties = { targetsIngesteld: true, weekdataPerEntiteit: false, accountWeken: weekSet };
  const md = "## Samenvatting\n\nIn de week van 23 november viel 44% van de conversiewaarde.";
  check("K3: de zin blijft staan in de nabewerking", nabewerkMaandrapport(md, opties).includes("week van 23 november"));
  check("K3: en K10 slaat er niet op aan", !keurMaandrapport(md, { stappenZonderData: [], weekdataPerEntiteit: false, accountWeken: weekSet }).some((f) => /^K10/.test(f)), JSON.stringify(keurMaandrapport(md, { stappenZonderData: [], weekdataPerEntiteit: false, accountWeken: weekSet })));
}
check("K3: de sectie van stap 1 noemt het formaat", /de week van 23 november/.test(sectie));

console.log(`weekverdeling: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
