// Test: de bronnen van het feitenblad worden volledig geladen (lib/analysis/maand-v3/bronnen-laden.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/maand-v3/__bronnen_laden_test.ts
//
// Review B1 op de run van 8 december (GO4 #21, #59, #86): de route las de 300 duurste zoekwoordrijen
// van 3.421 en de advertentiegroepen zonder paginering (1.084 rijen, PostgREST stopt op 1.000). Op het
// blad stond EXACT november daardoor op 9.526,61 kosten, werkelijk 12.904,71, en de cijferpoort dwong
// die foute som af. Deze nep-Supabase speelt het plafond van 1.000 rijen per verzoek na; de rijen zijn
// verzonnen in dezelfde vorm (aantallen zoals op 8 december, bedragen niet).

import type { SupabaseClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
import { afkappingBijLimiet, dekkingUitBlad, duursteRijen, laadAccountWeken, laadAdvertentiegroepenMaanden, laadApparatenAccount, laadProductenMaanden, laadProductLabels, laadUurschema, laadVerspillendeTermen, laadZoekwoordenMaanden, uurschemaNietInPeriode } from "./bronnen-laden";
import { dekkingsRegel } from "../monthly-acceptance";
import { BASIS_LABEL_DEKKING, BASIS_LABEL_DEKKING_AFGEKAPT } from "./diagnose-feiten";
import { bouwFeitenblad, zoekFeiten } from "./feitenblad";
import { toetsTekst } from "./cijferpoort";
import { lfBlokCInvoer, lfInvoer, SHOP_KAPPA } from "./__lf_vorm";

let passed = 0, failed = 0;
function check(naam: string, ok: boolean, detail = ""): void {
  if (ok) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${naam}  ${detail}`); }
}

type Rij = Record<string, unknown>;
const PLAFOND = 1000;

/** Een nep-Supabase: filters op client_id en month, sorteren, en hooguit 1.000 rijen per verzoek. */
function nepSupabase(tabellen: Record<string, Rij[]>): { client: SupabaseClient; verzoeken: () => number } {
  let verzoeken = 0;
  const bouw = (rijen: Rij[]) => {
    let r = [...rijen];
    const sorteer: Array<[string, boolean]> = [];
    let bereik: [number, number] | null = null;
    let limiet: number | null = null;
    const b = {
      select: () => b,
      eq: (k: string, v: unknown) => { r = r.filter((x) => x[k] === v); return b; },
      gte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) >= v); return b; },
      lte: (k: string, v: string) => { r = r.filter((x) => String(x[k]) <= v); return b; },
      order: (k: string, o?: { ascending?: boolean }) => { sorteer.push([k, o?.ascending !== false]); return b; },
      range: (a: number, z: number) => { bereik = [a, z]; return b; },
      limit: (n: number) => { limiet = n; return b; },
      then: (ok: (v: { data: Rij[]; error: null }) => unknown) => {
        verzoeken += 1;
        const s = [...r].sort((x, y) => {
          for (const [k, op] of sorteer) {
            const a = x[k] as number | string, c = y[k] as number | string;
            if (a !== c) return (a < c ? -1 : 1) * (op ? 1 : -1);
          }
          return 0;
        });
        const [a, z] = bereik ?? [0, s.length - 1];
        const deel = s.slice(a, Math.min(z + 1, a + PLAFOND, limiet ?? Infinity));
        return Promise.resolve({ data: deel, error: null }).then(ok);
      },
    };
    return b;
  };
  const client = { from: (t: string) => bouw(tabellen[t] ?? []) } as unknown as SupabaseClient;
  return { client, verzoeken: () => verzoeken };
}

// Deterministisch pseudo-toeval: dezelfde rijen bij elke run.
let zaad = 7;
const toeval = () => { zaad = (zaad * 1103515245 + 12345) % 2147483648; return zaad / 2147483648; };

// 3.421 zoekwoordrijen over drie maanden, EXACT en PHRASE, met veel goedkope rijen in de staart.
const zoekwoorden: Rij[] = [];
for (let i = 0; i < 3421; i++) {
  const maand = ["2026-09-01", "2026-10-01", "2026-11-01"][i % 3];
  const kosten = Math.round((i < 200 ? 20 + toeval() * 60 : toeval() * 12) * 100) / 100;
  zoekwoorden.push({ id: i + 1, client_id: "nep", month: maand, match_type: i % 7 < 4 ? "EXACT" : "PHRASE", keyword_text: `kw ${i}`, cost: kosten, conversions: 0, clicks: 3, impressions: 40 });
}
// 1.084 advertentiegroeprijen over 13 maanden; november heeft er 159.
const groepen: Rij[] = [];
const maanden = Array.from({ length: 13 }, (_, i) => { const d = new Date(Date.UTC(2025, 10 + i, 1)); return d.toISOString().slice(0, 10); });
let gid = 0;
for (const m of maanden) {
  const n = m === "2026-11-01" ? 159 : Math.floor((1084 - 159) / 12) + (m === "2025-11-01" ? (1084 - 159) % 12 : 0);
  for (let j = 0; j < n; j++) groepen.push({ id: ++gid, client_id: "nep", month: m, campaign_name: `Campagne ${j % 5}`, ad_group_name: `Groep ${j}`, cost: 10 + j, conversions: 1, conversions_value: 50, clicks: 5, impressions: 100 });
}

// Review C-c, punt 6: 1.500 Shopping-productrijen over drie maanden. De 300 duurste hebben een custom label, de
// 1.200 goedkope niet, en die wegen samen zwaarder: over alle rijen is de dekking 3.000 van 9.000 (een derde, onder
// de helft: bucketing is een kans), over de 300 duurste 100% (geen kans). De grens beslist dus op wat er geladen is.
const producten: Rij[] = Array.from({ length: 1500 }, (_, i) => ({
  id: i + 1, client_id: "nep", date: ["2026-09-01", "2026-10-01", "2026-11-01"][i % 3], campaign_name: SHOP_KAPPA, product_item_id: `p${i}`,
  cost: i < 300 ? 10 : 5, custom_label_0: i < 300 ? "bestseller" : null,
}));

const somEXACT = zoekwoorden.filter((r) => r.month === "2026-11-01" && r.match_type === "EXACT").reduce((a, r) => a + Number(r.cost), 0);
const { client, verzoeken } = nepSupabase({ ads_keyword_performance_monthly: zoekwoorden, ads_adgroup_monthly: groepen, google_ads_product_performance: producten });

async function main(): Promise<void> {
  const kw = await laadZoekwoordenMaanden(client, "nep", "2026-09-01", "2026-11-30");
  check("alle 3.421 zoekwoordrijen, voorbij het plafond van 1.000", kw.data.length === 3421 && !kw.afgekapt, `${kw.data.length} ${kw.afgekapt}`);
  check("in pagina's van 1.000 (4 verzoeken)", verzoeken() === 4, String(verzoeken()));
  const ag = await laadAdvertentiegroepenMaanden(client, "nep", "2025-11-01", "2026-11-30");
  check("alle 1.084 advertentiegroeprijen, ook de 159 van november", ag.data.length === 1084 && ag.data.filter((r) => r.month === "2026-11-01").length === 159, String(ag.data.length));
  const krap = await laadZoekwoordenMaanden(client, "nep", "2026-09-01", "2026-11-30", 2000);
  check("een bron die op zijn maximum stopt, zegt dat (afgekapt)", krap.afgekapt && krap.data.length === 2000);

  // Het blad op de volledige rijen: de matchtypesom is de som over ALLE rijen.
  const blad = bouwFeitenblad(lfInvoer({ zoekwoorden: kw.data }));
  const exact = zoekFeiten(blad, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "kosten", relatie: "waarde", periode: "2026-11" })[0];
  check("EXACT november op het blad = de som over alle rijen", !!exact && Math.abs(exact.waarde - somEXACT) < 0.005, `${exact?.waarde} tegen ${somEXACT}`);
  // Zo ging het op 8 december: de 300 duurste rijen geven een andere som, en die kreeg een id.
  const oud = bouwFeitenblad(lfInvoer({ zoekwoorden: duursteRijen(zoekwoorden, 300) }));
  const oudExact = zoekFeiten(oud, { niveau: "zoekwoordtype", naam: "EXACT", metriek: "kosten", relatie: "waarde", periode: "2026-11" })[0];
  check("(de 300 duurste rijen gaven een te lage som: het patroon van 8 december)", !!oudExact && oudExact.waarde < somEXACT - 100, `${oudExact?.waarde} tegen ${somEXACT}`);
  const juisteZin = `EXACT had in november ${blad.valuta ? "US$ " : ""}${somEXACT.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} kosten.`;
  check("de juiste som gaat door de poort", toetsTekst(juisteZin, blad).zinnen[0]?.uitkomst === "goed", `${juisteZin} -> ${toetsTekst(juisteZin, blad).zinnen[0]?.uitkomst}`);

  // De custom labels over alle productrijen, niet de 300 duurste (review C-c, punt 6).
  const labels = await laadProductLabels(client, "nep", "2026-09-01", "2026-11-30");
  check("labels: alle 1.500 productrijen, voorbij het plafond van 1.000", labels.data.length === 1500 && !labels.afgekapt, String(labels.data.length));
  const dekking = (rijen: Rij[], afgekapt = false) => bouwFeitenblad(lfBlokCInvoer({ productLabels: rijen, productLabelsAfgekapt: afgekapt })).feiten.find((f) => f.basis === BASIS_LABEL_DEKKING || f.basis === BASIS_LABEL_DEKKING_AFGEKAPT);
  const alle = dekking(labels.data);
  check("labels: het aandeel over alle rijen (een derde), met de basis 'de Shopping-producten'", !!alle && Math.abs(alle.waarde - 100 / 3) < 1e-9 && alle.basis === BASIS_LABEL_DEKKING, JSON.stringify(alle));
  const oud300 = dekking(duursteRijen(producten, 300));
  check("(de 300 duurste rijen gaven 100%: het patroon van C-c)", !!oud300 && oud300.waarde === 100);
  const krapLabels = await laadProductLabels(client, "nep", "2026-09-01", "2026-11-30", 1000);
  const afgekapt = dekking(krapLabels.data, krapLabels.afgekapt);
  check("labels: een lader die op zijn plafond stopt, zegt dat, en het feit noemt de geladen rijen", krapLabels.afgekapt && afgekapt?.basis === BASIS_LABEL_DEKKING_AFGEKAPT, JSON.stringify(afgekapt?.basis));

  // Een bron die de route met een limiet laadt (advertenties 100, doelgroepen 100): bij precies de
  // limiet is hij afgekapt, eronder niet.
  check("afkappingBijLimiet: 100 van 100 is afgekapt", afkappingBijLimiet("ads_creative_performance", new Array(100).fill({}), 100)?.geladen === 100);
  check("afkappingBijLimiet: 99 van 100 niet", afkappingBijLimiet("ads_creative_performance", new Array(99).fill({}), 100) === null);

  await rondeDrie();
  console.log(`bronnen-laden: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

// ── Ronde 3 (onderzoek stap 1): de lezers die de route vroeger zelf deed ─────
//
// Het patroon van de klant van de jury (aantallen zoals op 11 december, bedragen verzonnen): 894 verspillende
// zoektermen (de route las er 500), 1.270 productrijen (de route las de 200 duurste), per maand 5 apparaatrijen van het
// account plus 38 per campagne (de prompt van stap 10 telde het account twee keer), één uurschemavenster van
// 2025-10-01 t/m 2026-12-11 (stap 12 noemde dat "november"), en een week die over het einde van november loopt.
async function rondeDrie(): Promise<void> {
  const verspild: Rij[] = Array.from({ length: 894 }, (_, i) => ({ id: i + 1, client_id: "nep", week_start: ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23"][i % 4], search_term: `term ${i}`, cost: 1 + (i % 50), conversions: 0 }));
  const productMaanden: Rij[] = Array.from({ length: 1270 }, (_, i) => ({ id: i + 1, client_id: "nep", month: ["2026-09-01", "2026-10-01", "2026-11-01"][i % 3], product_title: `product ${i}`, campaign_name: SHOP_KAPPA, cost: i < 200 ? 50 : 2, conversions: 0, conversions_value: 0, clicks: 1, impressions: 10 }));
  const apparaten: Rij[] = [];
  let aid = 0;
  for (const m of ["2026-09-01", "2026-10-01", "2026-11-01"]) {
    for (const d of ["MOBILE", "DESKTOP", "TABLET", "CONNECTED_TV", "OTHER"]) apparaten.push({ id: ++aid, client_id: "nep", month: m, level: "account", device: d, campaign_name: null, cost: 100, conversions: 1, conversions_value: 10, clicks: 10, impressions: 100 });
    for (let c = 0; c < 38; c++) apparaten.push({ id: ++aid, client_id: "nep", month: m, level: "campaign", device: ["MOBILE", "DESKTOP"][c % 2], campaign_name: `Campagne ${c}`, cost: 500 / 38, conversions: 0, conversions_value: 0, clicks: 1, impressions: 10 });
  }
  const uurBreed: Rij[] = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, client_id: "nep", period_start: "2025-10-01", period_end: "2026-12-11", day_of_week: "MONDAY", hour_of_day: i % 24, campaign_id: String(i), cost: 1, conversions: 0, conversions_value: 0 }));
  const uurNov: Rij[] = Array.from({ length: 24 }, (_, i) => ({ id: 5000 + i, client_id: "nep", period_start: "2026-11-01", period_end: "2026-11-30", day_of_week: "SUNDAY", hour_of_day: i, campaign_id: "1", cost: 2, conversions: 1, conversions_value: 20 }));
  const weken: Rij[] = ["2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07"].map((w, i) => ({ id: i + 1, client_id: "nep", week_start: w, cost: 100, conversions: 1, conversions_value: 10, clicks: 5, impressions: 50 }));
  const { client: c3 } = nepSupabase({ ads_search_terms_wasteful: verspild, ads_product_performance_monthly: productMaanden, ads_device_performance_monthly: apparaten, ads_ad_schedule_performance: uurBreed, ads_account_weekly: weken });

  const v = await laadVerspillendeTermen(c3, "nep", "2026-11", "2026-11-30");
  check("r3 verspillende zoektermen: alle 894, niet de 500 duurste", v.data.length === 894 && !v.afgekapt, `${v.data.length} ${v.afgekapt}`);
  const pKrap = await laadProductenMaanden(c3, "nep", "2026-09-01", "2026-11-30", 1000);
  check("r3 een lezer die op zijn plafond stopt, zegt dat (afgekapt)", pKrap.afgekapt && pKrap.data.length === 1000, `${pKrap.afgekapt} ${pKrap.data.length}`);
  check("r3 verspillende zoektermen: op kosten gesorteerd (de duurste eerst)", Number(v.data[0]?.cost) === 50);

  const p = await laadProductenMaanden(c3, "nep", "2026-09-01", "2026-11-30");
  check("r3 producten per maand: alle 1.270, niet de 200 duurste", p.data.length === 1270 && !p.afgekapt, String(p.data.length));

  const a = await laadApparatenAccount(c3, "nep", "2026-09-01", "2026-11-30");
  const oktober = a.data.filter((r) => r.month === "2026-10-01");
  check("r3 apparaten: alleen level = 'account' (5 per maand, geen 38 campagnerijen)", a.data.length === 15 && oktober.length === 5 && a.data.every((r) => r.level === "account"), String(a.data.length));
  const somOkt = oktober.reduce((x, r) => x + Number(r.cost), 0);
  const somOud = apparaten.filter((r) => r.month === "2026-10-01").reduce((x, r) => x + Number(r.cost), 0);
  check("r3 apparaten: de som van oktober is het account, niet twee keer (patroon 2 x 28.217)", somOkt === 500 && Math.abs(somOud - 1000) < 1e-9, `${somOkt} / ${somOud}`);

  const u = await laadUurschema(c3, "nep", "2026-11", "2026-11-30");
  check("r3 uurschema: een venster van veertien maanden past niet in november: geen rijen", !u.past && u.data.length === 0, `${u.past} ${u.data.length}`);
  check("r3 uurschema: zegt welk venster er wel is", u.beschikbaar?.van === "2025-10-01" && u.beschikbaar?.tot === "2026-12-11", JSON.stringify(u.beschikbaar));
  const { client: c4 } = nepSupabase({ ads_ad_schedule_performance: [...uurBreed, ...uurNov] });
  const u2 = await laadUurschema(c4, "nep", "2026-11", "2026-11-30");
  check("r3 uurschema: een venster binnen november wordt gelezen, het brede niet", u2.past && u2.data.length === 24 && u2.data.every((r) => r.period_start === "2026-11-01"), String(u2.data.length));
  const sectie = uurschemaNietInPeriode("2026-11", u.beschikbaar);
  check("r3 uurschema: stap 12 krijgt 'niet in deze periode beschikbaar' en geen ander venster", /Niet in deze periode beschikbaar/.test(sectie) && /GEEN oordeel/.test(sectie) && /2025-10-01 t\/m 2026-12-11/.test(sectie), sectie);

  const w = await laadAccountWeken(c3, "nep", "2026-10-01", "2026-11-30");
  const ws = w.data.map((r) => String(r.week_start));
  check("r3 weken: alleen hele weken tot en met het einde van de focusmaand (geen 30 november, geen december)", ws.includes("2026-11-23") && !ws.includes("2026-11-30") && !ws.includes("2026-12-07"), ws.join(","));
  check("r3 weken: met waarde", w.data.every((r) => r.conversions_value !== undefined));

  // De dekking uit wat het blad las.
  const dekking = dekkingUitBlad({ product: { bron: "ads_product_performance_monthly", geladen: 25000, limiet: null } }, { uurschema: u, focusMaand: "2026-11" });
  check("r3 dekking: een afgekapt niveau van het blad is 'deels', met het aantal gelezen rijen", dekking.some((d) => d.naam === "producten (stap 6)" && /^deels: 25\.000 rijen gelezen/.test(d.reden)), JSON.stringify(dekking));
  check("r3 dekking: een uurschema buiten de periode is niet bekeken, met het venster", dekking.some((d) => d.naam === "uurschema (stap 12)" && /niet in deze periode beschikbaar/.test(d.reden)), JSON.stringify(dekking));
  const regel = dekkingsRegel([{ stepNumber: 12, stepName: "Schema", model: "x" }] as never, dekking) ?? "";
  check("r3 dekking: de regel zegt het (niet 'alle stappen hadden data' zonder meer)", /Ook niet bekeken: uurschema \(stap 12\)/.test(regel) && /Deels bekeken: producten \(stap 6\)/.test(regel), regel);
  check("r3 dekking: niets afgekapt en het uurschema past: geen regels", dekkingUitBlad({}, { uurschema: u2 }).length === 0);

  // De route gebruikt de lezers, niet meer zijn eigen limieten.
  const route = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  check("r3 route: verspillende zoektermen via de lezer, geen .limit(500)", /laadVerspillendeTermen\(/.test(route) && !/ads_search_terms_wasteful"\)\.select\("\*"\)[^\n]*\.limit\(500\)/.test(route));
  check("r3 route: apparaten, uurschema, producten en weken via de lezers", /laadApparatenAccount\(/.test(route) && /laadUurschema\(/.test(route) && /laadProductenMaanden\(/.test(route) && /laadAccountWeken\(/.test(route)
    && !/from\("ads_device_performance_monthly"\)/.test(route) && !/from\("ads_ad_schedule_performance"\)/.test(route) && !/from\("ads_product_performance_monthly"\)/.test(route));
  check("r3 route: de dekking volgt uit het blad (dekkingUitBlad) en het uurschema", /dekkingUitBlad\(feitenblad\.afgekapt, \{ uurschema: scheduleRes/.test(route));
  check("r3 route: stap 12 zegt 'niet in deze periode' als het uurschema niet past", /scheduleRes\.past\s*\?\s*\(formatSchemaSectieJaar\([^]*?\?\?\s*formatSchemaSectie\(/.test(route) && /uurschemaNietInPeriode\(analysisMonth/.test(route));
}

main().catch((e) => { console.error(e); process.exit(1); });
