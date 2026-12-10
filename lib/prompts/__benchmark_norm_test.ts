// Eén norm per analyse: de sectorbenchmark waar die er is, de vaste bereiken alleen als gelabelde
// vuistregel. Draaien: tsx --tsconfig ./tsconfig.json lib/prompts/__benchmark_norm_test.ts
//
// ── WAAROM DEZE TEST BESTAAT ────────────────────────────────────────────────
//
// De system prompt van elke Google-analyse gaf vaste "Gezonde CTR / Conv. Rate / CPC"-bereiken, en
// de invoer van dezelfde analyse de sectorbenchmark uit benchmark_sectors. Die spraken elkaar tegen.
// Met de rijen van ecommerce_mid_ticket (de sector van de demo en van elke ecommerce-klant zonder
// sector): een Search-CTR van 3,0% is volgens de vaste bereiken "gezond" (3%-8%) en volgens de
// sector "slechter dan sector" (mediaan 4,5%; gelijk binnen 4,275%-4,725%), en een Search-CPC van
// €2,05 is "te hoog" (€0,50-€2,00) tegenover "gelijk aan sector" (mediaan €2,0). Het model kreeg
// twee normen en koos zelf. Op de demo zelf zijn ze het toevallig eens (Search-CTR 5,27% en CPC
// €1,7 zijn "gezond" en "beter dan sector"), dus een demorun liet het verschil niet zien.
//
// Wat vastligt: met normBron "sector" staat geen enkel bereik in de prompt, wel de norm-alinea (en in
// de maand de sectortabel zelf, zodat stap 2 t/m 13 dezelfde norm zien); met "vuistregel" (en zonder
// optie) staan de bereiken er letterlijk, onder een kop die ze "algemene vuistregel" noemt; Meta,
// LinkedIn en Microsoft blijven byte-gelijk; en elke Google-aanroep in de drie routes geeft de normBron
// door. Uitleg en gevallen: docs/benchmark-norm.md.
//
// De toetsset van de Google-weekanalyse (lib/eval/toetsset-google-week*) is hier NIET voor gebruikt
// en hoort dat ook niet te worden: hij meet achteraf, hij stemt niet af.

import { readFileSync } from "node:fs";
import {
  bepaalNormBron, buildWeeklyStep1Prompt, buildWeeklyStep2Prompt, buildWeeklyStep3Prompt, buildWeeklyPrompt,
  buildBiWeeklyStep1Prompt, buildBiWeeklyStep2Prompt, buildBiWeeklyStep3Prompt, buildBiWeeklyStep4Prompt, buildBiWeeklyPrompt,
  buildMonthlyStepPrompt, buildMonthlyPrompt, MONTHLY_BENCHMARKS, MONTHLY_ALGEMENE_BEREIKEN, GOOGLE_BENCHMARK_REGELS,
  GOOGLE_ALGEMENE_BEREIKEN, SECTOR_NORM_KOP, VUISTREGEL_KOP, WEEKLY_FINDINGS_SYSTEM, BIWEEKLY_FINDINGS_SYSTEM,
  type AccountType, type NormBron, type ChannelPromptConfig,
} from "./sop-prompts";
import { IS_LOSS_ALARM_PCT } from "../analysis/thresholds";
import { META_BENCHMARKS } from "../analysis/adapters/meta-ads";
import { LINKEDIN_BENCHMARKS } from "../analysis/adapters/linkedin-ads";
import { MICROSOFT_BENCHMARKS } from "../analysis/adapters/microsoft-ads";
import "../analysis/adapters/google-ads"; // registreert zichzelf
import { getAdapter } from "../analysis/channel-adapter";
import { SECTOR_LABELBLOK_KOP } from "../analysis/comparison-facts";
import { formatSectorBenchmarkTabel } from "../analysis/expert-layers";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; }
  else { failed++; console.log("  FAIL  " + name + "  " + detail.slice(0, 400)); }
}

const AT: AccountType[] = ["ecommerce_roas", "ecommerce_cpa", "leadgen_cpa", "leadgen_volume", "hybrid"];
const regels = (s: string) => s.split("\n").filter(Boolean);
const D = "## Doelen\nTest";
const STAP = "## Stap 1\nA.";
const GOOGLE_RECORD: ChannelPromptConfig = { channel: "google_ads", benchmarks: MONTHLY_BENCHMARKS, issueClusters: [], entityTypes: [] };
// Een kopie van het Google-record: de keuze voor het normblok hangt aan het kanaal, niet aan de referentie.
const GOOGLE_KOPIE: ChannelPromptConfig = { channel: "google_ads", benchmarks: { ...MONTHLY_BENCHMARKS }, issueClusters: [], entityTypes: [] };

// benchmark_sectors, ecommerce_mid_ticket (zelfde rijen als __biweekly_vergelijking_test.ts).
const SECTOR = [
  ["avg_cpc_search", "1.0", "2.0", "3.5", "5.5"],
  ["avg_cpc_shopping", "0.2", "0.45", "0.8", "1.3"],
  ["conversion_rate", "1.0", "2.5", "4.5", "7.0"],
  ["cpa", "40.0", "20.0", "12.0", "7.0"],
  ["ctr_search", "2.0", "4.5", "7.5", "11.0"],
  ["ctr_shopping", "0.4", "0.9", "1.6", "2.8"],
  ["roas", "2.0", "3.68", "6.0", "9.0"],
].map(([metric, low, median, high, top10]) => ({ sector: "ecommerce_mid_ticket", metric, low, median, high, top10, account_type: "ecommerce_roas" }));
const TABEL = formatSectorBenchmarkTabel("ecommerce_mid_ticket", SECTOR as never, "ecommerce_roas");
// Wat de maandroute in de system prompt zet: alleen CTR, conversieratio en CPC.
const NORM_TABEL = formatSectorBenchmarkTabel("ecommerce_mid_ticket", SECTOR as never, "ecommerce_roas", { alleenNorm: true });

type Vorm = "lang" | "kort";
type Prompt = { naam: string; vorm: Vorm; p: string };

/** Alle Google-prompts van één accounttype bij een gegeven optie (undefined = oude aanroep zonder opties). */
function googlePrompts(at: AccountType, normBron: NormBron | undefined): Prompt[] {
  const o = normBron === undefined ? undefined : { normBron };
  const uit: Prompt[] = [
    { naam: "weekly 1", vorm: "lang", p: o ? buildWeeklyStep1Prompt(D, at, "google_ads", o) : buildWeeklyStep1Prompt(D, at) },
    { naam: "weekly 2", vorm: "lang", p: o ? buildWeeklyStep2Prompt(D, at, "google_ads", o) : buildWeeklyStep2Prompt(D, at) },
    { naam: "weekly 3", vorm: "lang", p: o ? buildWeeklyStep3Prompt(D, at, "google_ads", o) : buildWeeklyStep3Prompt(D, at) },
    { naam: "biweekly 1", vorm: "lang", p: o ? buildBiWeeklyStep1Prompt(D, at, "x", "google_ads", o) : buildBiWeeklyStep1Prompt(D, at, "x") },
    { naam: "biweekly 2", vorm: "lang", p: o ? buildBiWeeklyStep2Prompt(D, at, "x", "google_ads", o) : buildBiWeeklyStep2Prompt(D, at, "x") },
    { naam: "biweekly 3", vorm: "lang", p: o ? buildBiWeeklyStep3Prompt(D, at, "x", "google_ads", o) : buildBiWeeklyStep3Prompt(D, at, "x") },
    { naam: "biweekly 4", vorm: "lang", p: o ? buildBiWeeklyStep4Prompt(D, at, "x", "google_ads", o) : buildBiWeeklyStep4Prompt(D, at, "x") },
    { naam: "biweekly 4 zonder data", vorm: "lang", p: buildBiWeeklyStep4Prompt(D, at, "x", "google_ads", { stap4ZonderData: true, ...(o ?? {}) }) },
    { naam: "maand zonder kanaal", vorm: "kort", p: o ? buildMonthlyStepPrompt(D, at, STAP, undefined, undefined, undefined, undefined, o) : buildMonthlyStepPrompt(D, at, STAP) },
    { naam: "maand Google-record", vorm: "kort", p: o ? buildMonthlyStepPrompt(D, at, STAP, undefined, GOOGLE_RECORD, undefined, undefined, o) : buildMonthlyStepPrompt(D, at, STAP, undefined, GOOGLE_RECORD) },
    { naam: "maand kopie Google-record", vorm: "kort", p: o ? buildMonthlyStepPrompt(D, at, STAP, undefined, GOOGLE_KOPIE, undefined, undefined, o) : buildMonthlyStepPrompt(D, at, STAP, undefined, GOOGLE_KOPIE) },
    { naam: "maand getAdapter(google_ads)", vorm: "kort", p: o ? buildMonthlyStepPrompt(D, at, STAP, undefined, getAdapter("google_ads"), undefined, undefined, o) : buildMonthlyStepPrompt(D, at, STAP, undefined, getAdapter("google_ads")) },
  ];
  return uit;
}
const bereiken = (at: AccountType, vorm: Vorm) => (vorm === "lang" ? GOOGLE_ALGEMENE_BEREIKEN[at] : MONTHLY_ALGEMENE_BEREIKEN[at]);

console.log("T1/T2. bepaalNormBron");
{
  for (const [o, naam] of [[{}, "{}"], [{ sectorTabel: "" }, "lege tabel"], [{ sectorTabel: "  \n" }, "witruimte"], [{ sectorTabel: null, sectorLabels: 0 }, "null en 0"], [{ sectorLabels: null }, "labels null"]] as const) {
    check(`T1 ${naam} -> vuistregel`, bepaalNormBron(o) === "vuistregel");
  }
  for (const [o, naam] of [[{ sectorTabel: "\n\n## Sectorale benchmarks: X" }, "tabel"], [{ sectorLabels: 1 }, "1 label"], [{ sectorTabel: "", sectorLabels: 3 }, "geen tabel, 3 labels"], [{ sectorTabel: "x", sectorLabels: 0 }, "tabel, 0 labels"]] as const) {
    check(`T2 ${naam} -> sector`, bepaalNormBron(o) === "sector");
  }
}

console.log("T3. Sector: geen enkel bereik, wel de norm-alinea");
for (const at of AT) {
  const alleBereikregels = [...regels(GOOGLE_ALGEMENE_BEREIKEN[at]), ...regels(MONTHLY_ALGEMENE_BEREIKEN[at])];
  for (const { naam, p } of googlePrompts(at, "sector")) {
    const t = `${at} ${naam}`;
    for (const r of alleBereikregels) check(`T3 ${t}: zonder "${r}"`, !p.includes(r));
    check(`T3 ${t}: geen "Gezonde CTR/Conv/CPC"`, !/Gezonde (CTR|Conv|CPC)/.test(p));
    check(`T3 ${t}: geen "Shopping/Search CTR:"`, !/(Shopping|Search) (CTR|Conv\. Rate):/.test(p));
    check(`T3 ${t}: norm-kop`, p.includes(SECTOR_NORM_KOP));
    check(`T3 ${t}: de enige norm`, p.includes("De enige norm voor CTR, conversieratio en CPC is de sectorbenchmark"));
    check(`T3 ${t}: beperkt tot de drie KPI's`, p.includes("Gebruik voor deze drie KPI's geen vaste bereiken"));
    check(`T3 ${t}: geen vuistregelkop`, !p.includes(VUISTREGEL_KOP));
  }
}

console.log("T3a. De normtabel: alleen CTR, conversieratio en CPC");
{
  // In de system prompt van elke maandstap. CPA en ROAS hebben daar het doel van de klant als norm;
  // een sectorrij ernaast (ROAS mediaan 3.68x, "ruim beter" vanaf 6x) gaf weer twee normen.
  for (const r of ["| CTR Search", "| CTR Shopping", "| Conversieratio |", "| Gem. CPC Search", "| Gem. CPC Shopping"]) {
    check(`T3a normtabel bevat "${r}"`, NORM_TABEL.split("\n").some((l) => l.startsWith(r)), NORM_TABEL);
  }
  check("T3a normtabel: vijf rijen", NORM_TABEL.split("\n").filter((l) => /^\| (CTR|Conversieratio|Gem\. CPC)/.test(l)).length === 5, NORM_TABEL);
  check("T3a normtabel zonder ROAS", !/\| ROAS \|/.test(NORM_TABEL), NORM_TABEL);
  check("T3a normtabel zonder CPA", !NORM_TABEL.includes("CPA (lager is beter)"), NORM_TABEL);
  check("T3a normtabel zonder margezin", !NORM_TABEL.includes("beoordeel ROAS"), NORM_TABEL);
  check("T3a normtabel noemt CPA niet in de leeswijzer", !/CPA/.test(NORM_TABEL), NORM_TABEL);
  check("T3a normtabel dezelfde kop", NORM_TABEL.trim().startsWith("## Sectorale benchmarks:"), NORM_TABEL);
  // De volledige tabel (invoer van stap 1, weekly, biweekly) is ongewijzigd.
  check("T3a volledige tabel houdt ROAS, CPA en margezin", /\| ROAS \|/.test(TABEL) && TABEL.includes("CPA (lager is beter)") && TABEL.includes("beoordeel ROAS"), TABEL);
  check("T3a volledige tabel: leeswijzer ongewijzigd", TABEL.includes("(bij CPA en CPC is lager beter)"));
  // Een sector met alleen CPA/ROAS-rijen geeft een lege normtabel: dan alleen de norm-alinea.
  const alleenRoas = formatSectorBenchmarkTabel("ecommerce_mid_ticket", SECTOR.filter((r) => r.metric === "roas" || r.metric === "cpa") as never, "ecommerce_roas", { alleenNorm: true });
  check("T3a alleen CPA/ROAS -> lege normtabel", alleenRoas === "", alleenRoas);
}

console.log("T3b. Maand, sector met normtabel: de normtabel in elke stap, nog steeds geen bereik, geen CPA/ROAS-norm");
for (const at of AT) {
  for (const rec of [undefined, GOOGLE_RECORD, GOOGLE_KOPIE]) {
    const p = buildMonthlyStepPrompt(D, at, "## Stap 8\nB.", "vorige", rec, undefined, undefined, { normBron: "sector", sectorTabel: NORM_TABEL });
    const t = `${at} ${rec ? (rec === GOOGLE_RECORD ? "record" : "kopie") : "zonder kanaal"}`;
    check(`T3b ${t}: tabel staat erin`, NORM_TABEL.trim().length > 0 && p.includes(NORM_TABEL.trim()));
    check(`T3b ${t}: geen ROAS- of CPA-sectorrij, geen margezin`, !/\| ROAS \|/.test(p) && !p.includes("CPA (lager is beter)") && !p.includes("beoordeel ROAS in context van de marge"));
    check(`T3b ${t}: tabel direct onder de norm-alinea`, p.indexOf(SECTOR_NORM_KOP) < p.indexOf("## Sectorale benchmarks:") && p.indexOf("## Sectorale benchmarks:") < p.indexOf("## Stap 8"));
    check(`T3b ${t}: geen bereik`, !/Gezonde (CTR|Conv|CPC)/.test(p) && !/(Shopping|Search) (CTR|Conv\. Rate):/.test(p));
    // De tabel hoort bij de sector; bij de vuistregel wordt hij genegeerd (er is dan geen tabel).
    const v = buildMonthlyStepPrompt(D, at, STAP, undefined, rec, undefined, undefined, { normBron: "vuistregel", sectorTabel: TABEL });
    check(`T3b ${t}: vuistregel negeert de tabel`, v === buildMonthlyStepPrompt(D, at, STAP, undefined, rec, undefined, undefined, { normBron: "vuistregel" }));
  }
  // Sector zonder tabel (alleen labels): alleen de norm-alinea, geen lege kop.
  const zonder = buildMonthlyStepPrompt(D, at, STAP, undefined, undefined, undefined, undefined, { normBron: "sector", sectorTabel: "  " });
  check(`T3b ${at}: lege tabel = alleen norm-alinea`, zonder === buildMonthlyStepPrompt(D, at, STAP, undefined, undefined, undefined, undefined, { normBron: "sector" }));
}

console.log("T4. Vuistregel: alle bereiken letterlijk, onder de gelabelde kop");
for (const at of AT) {
  for (const { naam, vorm, p } of googlePrompts(at, "vuistregel")) {
    const t = `${at} ${naam}`;
    const set = regels(bereiken(at, vorm));
    for (const r of set) check(`T4 ${t}: bevat "${r}"`, p.includes(r));
    check(`T4 ${t}: vuistregelkop`, p.includes(VUISTREGEL_KOP));
    check(`T4 ${t}: zegt dat er geen sectorbenchmark in de invoer staat`, p.includes("In de invoer van deze analyse staat geen sectorbenchmark"));
    check(`T4 ${t}: kop vóór het eerste bereik`, p.indexOf(VUISTREGEL_KOP) >= 0 && p.indexOf(VUISTREGEL_KOP) < p.indexOf(set[0]));
    check(`T4 ${t}: geen sectornorm-kop`, !p.includes(SECTOR_NORM_KOP));
    check(`T4 ${t}: nooit "sector" noemen`, p.includes("nooit \"sector\""));
    check(`T4 ${t}: nooit sector_benchmark`, p.includes("benchmark_type \"sector_benchmark\""));
  }
  // De bereiken zelf wijzen niet naar een sector (was: "€1,00 - €5,00 afhankelijk van sector").
  check(`T4 ${at}: bereiken zonder het woord sector`, !/sector/i.test(GOOGLE_ALGEMENE_BEREIKEN[at]) && !/sector/i.test(MONTHLY_ALGEMENE_BEREIKEN[at]));
}

console.log("T5. Drempels en werkregels in beide varianten");
for (const at of AT) {
  for (const nb of ["sector", "vuistregel"] as const) {
    for (const { naam, vorm, p } of googlePrompts(at, nb)) {
      const t = `${at} ${nb} ${naam}`;
      const blok = vorm === "kort" ? MONTHLY_BENCHMARKS[at] : GOOGLE_BENCHMARK_REGELS[at];
      for (const r of regels(blok)) check(`T5 ${t}: "${r}"`, p.includes(r));
      if (at === "ecommerce_roas") check(`T5 ${t}: IS-alarm`, p.includes(`>${IS_LOSS_ALARM_PCT}%`));
      // Eigenaar, vraag 19 (10 dec 2026): de PMax-regel noemt alleen nog de evaluatieduur ("beoordeel na ... weken"), geen
      // "leerfase met 50+ conversies". Was: /PMAX leerfase/.
      if (at !== "leadgen_cpa" && at !== "leadgen_volume") check(`T5 ${t}: PMAX-regel`, /PMax: beoordeel na/.test(p) && !/50\+\s*conversies/.test(p));
    }
  }
}

console.log("T6. Meta, LinkedIn, Microsoft: byte-gelijk, normBron genegeerd");
{
  const KANALEN = [["meta_ads", META_BENCHMARKS], ["linkedin_ads", LINKEDIN_BENCHMARKS], ["microsoft_ads", MICROSOFT_BENCHMARKS]] as const;
  for (const at of AT) {
    for (const [k, record] of KANALEN) {
      const t = `${at} ${k}`;
      const varianten = (f: (o: { normBron?: NormBron }) => string) => [f({}), f({ normBron: "sector" }), f({ normBron: "vuistregel" })];
      const cfg: ChannelPromptConfig = { channel: k, benchmarks: record, issueClusters: [], entityTypes: [] };
      const groepen: Array<[string, string[]]> = [
        ["weekly 1", varianten((o) => buildWeeklyStep1Prompt(D, at, k, o))],
        ["weekly 2", varianten((o) => buildWeeklyStep2Prompt(D, at, k, o))],
        ["weekly 3", varianten((o) => buildWeeklyStep3Prompt(D, at, k, o))],
        ["biweekly 1", varianten((o) => buildBiWeeklyStep1Prompt(D, at, "x", k, o))],
        ["biweekly 2", varianten((o) => buildBiWeeklyStep2Prompt(D, at, "x", k, o))],
        ["biweekly 3", varianten((o) => buildBiWeeklyStep3Prompt(D, at, "x", k, o))],
        ["biweekly 4", varianten((o) => buildBiWeeklyStep4Prompt(D, at, "x", k, o))],
        ["maand", [
          buildMonthlyStepPrompt(D, at, STAP, undefined, cfg),
          buildMonthlyStepPrompt(D, at, STAP, undefined, cfg, undefined, undefined, { normBron: "sector", sectorTabel: TABEL }),
          buildMonthlyStepPrompt(D, at, STAP, undefined, cfg, undefined, undefined, { normBron: "vuistregel" }),
        ]],
      ];
      for (const [naam, ps] of groepen) {
        check(`T6 ${t} ${naam}: drie varianten byte-gelijk`, ps[0] === ps[1] && ps[0] === ps[2]);
        check(`T6 ${t} ${naam}: eigen richtwaarden`, ps[0].includes(record[at]));
        check(`T6 ${t} ${naam}: geen normkop, geen vuistregelkop, geen Gezonde CTR`,
          !ps[0].includes(SECTOR_NORM_KOP) && !ps[0].includes(VUISTREGEL_KOP) && !ps[0].includes("Gezonde CTR"));
        // Ook voor alle drie de opties gelijk mag er geen normblok of sectortabel in: die horen alleen bij Google.
        check(`T6 ${t} ${naam}: geen "algemene vuistregel", geen "Sectorale benchmarks"`,
          !/algemene vuistregel/i.test(ps[0]) && !ps[0].includes("Sectorale benchmarks"));
      }
    }
  }
}

console.log("T7. Zonder opties = vuistregel");
for (const at of AT) {
  const oud = googlePrompts(at, undefined);
  const vuist = googlePrompts(at, "vuistregel");
  oud.forEach((o, i) => check(`T7 ${at} ${o.naam}: zonder opties = vuistregel`, o.p === vuist[i].p));
  const wp = buildWeeklyPrompt(D, at);
  check(`T7 ${at}: buildWeeklyPrompt met vuistregelkop`, wp.includes(VUISTREGEL_KOP));
  check(`T7 ${at}: buildBiWeeklyPrompt met vuistregelkop`, buildBiWeeklyPrompt(D, at, "x").includes(VUISTREGEL_KOP));
  check(`T7 ${at}: buildMonthlyPrompt (legacy) met vuistregelkop`, buildMonthlyPrompt(D, at).includes(VUISTREGEL_KOP));
}

console.log("T8. De constanten");
for (const at of AT) {
  for (const [naam, blok] of [["MONTHLY_BENCHMARKS", MONTHLY_BENCHMARKS[at]], ["GOOGLE_BENCHMARK_REGELS", GOOGLE_BENCHMARK_REGELS[at]]] as const) {
    check(`T8 ${at} ${naam}: geen "Gezonde"`, !blok.includes("Gezonde"), blok);
    check(`T8 ${at} ${naam}: geen CTR/Conv. Rate/CPC-bereik`, !/(CTR|Conv\. Rate|CPC)[^\n]*\d+(,\d+)?%?\s*-\s*/.test(blok), blok);
  }
  for (const [naam, blok] of [["MONTHLY_ALGEMENE_BEREIKEN", MONTHLY_ALGEMENE_BEREIKEN[at]], ["GOOGLE_ALGEMENE_BEREIKEN", GOOGLE_ALGEMENE_BEREIKEN[at]]] as const) {
    check(`T8 ${at} ${naam}: niet leeg, elke regel een opsomming`, regels(blok).length > 0 && regels(blok).every((r) => r.startsWith("- ")), blok);
  }
}

console.log("T9. De norm-alinea noemt de koppen zoals de rekenlaag ze schrijft");
{
  const p = buildWeeklyStep1Prompt(D, "ecommerce_roas", "google_ads", { normBron: "sector" });
  check("T9 de sectorprompt noemt SECTOR_LABELBLOK_KOP letterlijk", p.includes(`"${SECTOR_LABELBLOK_KOP}"`));
  check("T9 de tabel begint met ## Sectorale benchmarks:", TABEL.trim().startsWith("## Sectorale benchmarks:"), TABEL);
  check("T9 de norm-alinea noemt \"Sectorale benchmarks\"", p.includes(`"Sectorale benchmarks"`));
}

console.log("T9b. De extractie van weekly en biweekly: een vuistregel is nooit sector_benchmark");
{
  // De stapprompts van weekly en biweekly zijn vrije tekst; benchmark_type zet de extractie daarna.
  for (const [naam, s] of [["WEEKLY_FINDINGS_SYSTEM", WEEKLY_FINDINGS_SYSTEM], ["BIWEEKLY_FINDINGS_SYSTEM", BIWEEKLY_FINDINGS_SYSTEM]] as const) {
    check(`T9b ${naam}`, s.includes(`Een vergelijking met een "algemene vuistregel" of met een richtwaarde van Meta, LinkedIn of Microsoft is nooit "sector_benchmark"`));
  }
  // De blokken van Meta, LinkedIn en Microsoft noemen zichzelf "richtwaarden" en vallen dus niet onder
  // "algemene vuistregel"; de extractieregel moet ze daarom apart noemen. Breekt deze toets omdat een
  // record anders heet, pas dan de extractiezin mee aan.
  for (const [k, record] of [["meta", META_BENCHMARKS], ["linkedin", LINKEDIN_BENCHMARKS], ["microsoft", MICROSOFT_BENCHMARKS]] as const) {
    for (const at of AT) check(`T9b ${k} ${at}: record heet richtwaarden`, /richtwaarde/i.test(record[at]), record[at]);
  }
}

/** De argumenttekst van elke aanroep `naam(...)`, op haakjes geteld (zoals __vergelijking_aanroepers_test.ts). */
function aanroepen(bron: string, naam: string): string[] {
  const uit: string[] = [];
  let i = bron.indexOf(`${naam}(`);
  while (i >= 0) {
    let diepte = 0, j = i + naam.length;
    for (; j < bron.length; j++) {
      if (bron[j] === "(") diepte++;
      else if (bron[j] === ")" && --diepte === 0) break;
    }
    uit.push(bron.slice(i, j + 1));
    i = bron.indexOf(`${naam}(`, j);
  }
  return uit;
}
const ANDER_KANAAL = /"(meta_ads|linkedin_ads|microsoft_ads)"/;

console.log("T10. Elke Google-aanroep in de routes geeft normBron door");
{
  const week = readFileSync("app/api/analysis/weekly/route.ts", "utf8");
  const bw = readFileSync("app/api/analysis/biweekly/route.ts", "utf8");
  const maand = readFileSync("app/api/analysis/monthly/route.ts", "utf8");

  const weekGoogle = [1, 2, 3].flatMap((n) => aanroepen(week, `buildWeeklyStep${n}Prompt`)).filter((a) => !ANDER_KANAAL.test(a));
  check("T10 weekly: 3 Google-aanroepen", weekGoogle.length === 3, String(weekGoogle.length));
  for (const a of weekGoogle) check(`T10 weekly: ${a.slice(0, 40)} met normBron`, /\{ normBron \}/.test(a), a);

  const bwGoogle = [1, 2, 3, 4].flatMap((n) => aanroepen(bw, `buildBiWeeklyStep${n}Prompt`)).filter((a) => !ANDER_KANAAL.test(a));
  check("T10 biweekly: 4 Google-aanroepen", bwGoogle.length === 4, String(bwGoogle.length));
  // Strikt, zoals weekly: de berekende variabele zelf, niet een vaste waarde of undefined.
  for (const a of bwGoogle) check(`T10 biweekly: ${a.slice(0, 40)} met { normBron }`, /\{ (stap4ZonderData, )?normBron \}/.test(a), a);

  const post = maand.indexOf("export async function POST(");
  const voor = aanroepen(maand.slice(0, post), "buildMonthlyStepPrompt");
  const na = aanroepen(maand.slice(post), "buildMonthlyStepPrompt");
  check("T10 maand: 6 aanroepen in POST", na.length === 6, String(na.length));
  // Dezelfde ene variabele en dezelfde tabel in elke stap: één norm per run, en één cache-prefix.
  for (const a of na) check(`T10 maand: ${a.slice(0, 60).replace(/\s+/g, " ")} met { normBron, sectorTabel: normTabel }`,
    a.includes("{ normBron, sectorTabel: normTabel }"), a);
  check("T10 maand: één declaratie van normTabel in POST", (maand.slice(post).match(/const normTabel\b/g) ?? []).length === 1);
  check("T10 maand: de niet-Google-aanroepen (vóór POST) zonder normBron", voor.length === 3 && voor.every((a) => !a.includes("normBron")), String(voor.length));
  const declaraties = maand.slice(post).match(/const normBron\b/g) ?? [];
  check("T10 maand: één declaratie van normBron in POST", declaraties.length === 1, String(declaraties.length));
  check("T10 maand: normBron gedeclareerd vóór de eerste stap", maand.indexOf("const normBron") < maand.indexOf("const runNarrativeStep"));
  check("T10 weekly: één declaratie", (week.match(/const normBron\b/g) ?? []).length === 1);
  check("T10 biweekly: één declaratie", (bw.match(/const normBron\b/g) ?? []).length === 1);
}

console.log("T11. De normbron komt uit de sectorbenchmark van dezelfde invoer");
{
  const week = readFileSync("app/api/analysis/weekly/route.ts", "utf8");
  const bw = readFileSync("app/api/analysis/biweekly/route.ts", "utf8");
  const maand = readFileSync("app/api/analysis/monthly/route.ts", "utf8");
  // De hele toewijzing tot en met de puntkomma: de uitkomst van bepaalNormBron IS de normBron die
  // de aanroepen krijgen (T10), zonder bewerking erachter.
  check("T11 weekly", week.includes("const normBron = bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks });"));
  check("T11 biweekly normBron", bw.includes("const normBron = bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks, sectorLabels: aantalSectorlabels });"));
  check("T11 biweekly labels uit het feitenblok", bw.includes("aantalSectorlabels } = await bouwBiweeklyVergelijking({"));
  check("T11 maand", maand.includes("const normBron = bepaalNormBron({ sectorTabel: enrichment.sectorBenchmarks, sectorLabels: comparisonFacts?.benchmarkLabels.length ?? 0 });"));
  // De normtabel van de maand: dezelfde sector en rijen als de labels, alleen de normrijen.
  check("T11 maand normTabel", maand.includes("const normTabel = benchmarkSector ? formatSectorBenchmarkTabel(benchmarkSector, benchmarkRows, accountType, { alleenNorm: true }) : \"\";"));
  // Eén lezing (sectorKeuze), na de aanname van het accounttype; bij een rode meting zonder ingestelde
  // sector geen sector en geen rijen (review B2, sectorbenchmarkToegestaan).
  check("T11 maand sector en rijen uit één lezing", maand.includes("const sectorKeuze = await haalSectorBenchmarkRijen(supabase, accountType, clientId);")
    && maand.includes("const { sector: benchmarkSector, rijen: benchmarkRows } = sectorBenchmarkMag ? sectorKeuze : { sector: null, rijen: [] };")
    && (maand.match(/haalSectorBenchmarkRijen\(/g) ?? []).length === 1);
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
