// De cijfercontrole op een analyse van een echt account. ALLEEN LEZEN: alleen SELECT met LIMIT, geen
// model, geen Google. Gestart door scripts/cijfercontrole-analyse.mjs; uitleg in de kop van
// lib/eval/cijfercontrole.ts.

import { readFileSync, writeFileSync } from "node:fs";
import {
  bouwFeitenregister, controleerCijfers, feitLabel, leesMaandrun, maandPlus,
  type Feit, type ImpressieAandeelRij, type Metriek, type Niveau, type SegmentRij,
} from "../../lib/eval/cijfercontrole";
import { beoordeelAnalyse, PLAFONDS } from "../../lib/eval/analyse-rubric";

const argv = process.argv.slice(2);
const arg = (naam: string): string | null => {
  const i = argv.indexOf(`--${naam}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const heeft = (naam: string) => argv.includes(`--${naam}`);

const bestand = arg("bestand");
if (!bestand) {
  console.error("Gebruik: node scripts/cijfercontrole-analyse.mjs --bestand <analyse.md|monthly.json> [--klant gads-...] [--maand JJJJ-MM] [--json uit.json] [--alles] [--streng]");
  process.exit(2);
}
const inhoud = readFileSync(bestand, "utf8");
let tekst = inhoud;
let klant = arg("klant");
let maand = arg("maand");
if (bestand.endsWith(".json")) {
  const run = leesMaandrun(JSON.parse(inhoud));
  tekst = run.tekst;
  klant ??= run.klant;
  maand ??= run.focusMaand;
}
if (!klant || !/^[a-z0-9_-]+$/i.test(klant)) { console.error("Geef --klant (een client_id) of een monthly.json met clientId."); process.exit(2); }
if (!maand || !/^\d{4}-\d{2}$/.test(maand)) { console.error("Geef --maand JJJJ-MM of een monthly.json met period.end."); process.exit(2); }

const n = (v: unknown) => (v === null || v === undefined || v === "" ? 0 : Number(v));
const opt = (v: unknown) => (v === null || v === undefined || v === "" ? null : Number(v));
const m7 = (d: unknown) => String(d).slice(0, 7);

async function laad() {
  const { sql } = (await import("../supabase-sql.mjs")) as { sql: (q: string) => Promise<unknown> };
  const vraag = async <T,>(q: string): Promise<T[]> => {
    const r = await sql(q);
    if (!Array.isArray(r)) throw new Error(`Onverwacht antwoord: ${String(r).slice(0, 200)}`);
    return r as T[];
  };
  const k = `'${klant}'`;
  const van = `'${maandPlus(maand!, -13)}-01'`;
  const tot = `'${maandPlus(maand!, 1)}-01'`;
  const kortVan = `'${maandPlus(maand!, -3)}-01'`;
  const venster = `month between ${van} and ${tot}`;
  const kort = `month between ${kortVan} and ${tot}`;
  const som = "sum(impressions) impressions, sum(clicks) clicks, sum(cost) cost, sum(conversions) conversions, sum(conversions_value) conversions_value, count(*) n";
  // De verhoudingen zoals de tabel ze opslaat; alleen bruikbaar als er per groep een rij is (n = 1).
  const kol = (...k: string[]) => k.map((c) => `, max(${c}) ${c}`).join("");
  type R = Record<string, unknown>;
  const rij = (niveau: Niveau, naam: unknown, r: R, extra: Partial<SegmentRij> = {}): SegmentRij => ({
    niveau, naam: String(naam ?? ""), periode: extra.periode ?? m7(r.month),
    kosten: n(r.cost), conversies: n(r.conversions), waarde: n(r.conversions_value), klikken: n(r.clicks), vertoningen: n(r.impressions),
    ...extra,
  });
  // Tabelkolom -> metriek; ctr en conversion_rate zijn fracties, zoals metriekenVan ze verwacht.
  const OPGESLAGEN: Array<[string, Metriek]> = [["ctr", "ctr"], ["avg_cpc", "cpc"], ["cost_per_conversion", "cpa"], ["conversion_rate", "cvr"], ["roas", "roas"], ["cpa", "cpa"]];
  const metOpgeslagen = (r: R, s: SegmentRij): SegmentRij => {
    if (r.n !== undefined && Number(r.n) !== 1) return s;
    const o: Partial<Record<Metriek, number>> = {};
    for (const [c, m] of OPGESLAGEN) if (opt(r[c]) !== null) o[m] = Number(r[c]);
    return Object.keys(o).length ? { ...s, opgeslagen: o } : s;
  };

  const [acc, camp, adg, st, kw, cr, dev, net, netAcc, aud, land, landYoy, is, dag, dagCamp, regio] = await Promise.all([
    vraag<R>(`select month, impressions, clicks, cost, conversions, conversions_value, ctr, avg_cpc, cost_per_conversion, conversion_rate, roas from ads_account_monthly where client_id=${k} and ${venster} order by month limit 100`),
    vraag<R>(`select month, campaign_name, max(campaign_type) campaign_type, ${som}${kol("ctr", "avg_cpc", "cost_per_conversion", "conversion_rate", "roas")} from ads_campaign_monthly where client_id=${k} and ${venster} group by month, campaign_name limit 5000`),
    vraag<R>(`select month, campaign_name, ad_group_name, ${som}${kol("cpa", "roas")} from ads_adgroup_monthly where client_id=${k} and ${kort} group by month, campaign_name, ad_group_name limit 20000`),
    vraag<R>(`select month, search_term, campaign_name, ${som} from ads_search_terms_monthly where client_id=${k} and ${kort} group by month, search_term, campaign_name limit 20000`),
    vraag<R>(`select month, match_type, ${som} from ads_keyword_performance_monthly where client_id=${k} and ${venster} group by month, match_type limit 1000`),
    vraag<R>(`select month, ad_id, campaign_name, ${som}${kol("ctr", "conversion_rate")} from ads_creative_performance where client_id=${k} and ${kort} group by month, ad_id, campaign_name limit 20000`),
    vraag<R>(`select month, device, level, campaign_name, ${som}${kol("ctr", "avg_cpc", "conversion_rate", "cost_per_conversion")} from ads_device_performance_monthly where client_id=${k} and ${venster} group by month, device, level, campaign_name limit 5000`),
    vraag<R>(`select month, network_type, campaign_name, ${som} from ads_network_performance_monthly where client_id=${k} and ${venster} group by month, network_type, campaign_name limit 5000`),
    vraag<R>(`select month, network_type, ${som} from ads_network_performance_monthly where client_id=${k} and ${venster} group by month, network_type limit 1000`),
    vraag<R>(`select month, audience_name, campaign_name, ${som} from ads_audience_performance_monthly where client_id=${k} and ${venster} and audience_name <> '' group by month, audience_name, campaign_name limit 5000`),
    vraag<R>(`select month, country_code, ${som}${kol("ctr", "avg_cpc", "cost_per_conversion", "conversion_rate", "roas")} from ads_country_monthly where client_id=${k} and ${venster} group by month, country_code limit 1000`),
    vraag<R>(`select * from ads_country_yoy where client_id=${k} and ${venster} limit 1000`),
    vraag<R>(`select month, campaign_name, search_impression_share, search_budget_lost_is, search_rank_lost_is, budget_utilization, daily_budget from ads_campaign_impression_share where client_id=${k} and ${venster} limit 5000`),
    vraag<R>(`select period_start, period_end, day_of_week, ${som} from ads_ad_schedule_performance where client_id=${k} group by period_start, period_end, day_of_week limit 1000`),
    vraag<R>(`select period_start, period_end, day_of_week, campaign_name, ${som} from ads_ad_schedule_performance where client_id=${k} group by period_start, period_end, day_of_week, campaign_name limit 5000`),
    // Leeg tot de sync van 9 december 2026 de regio's aanvult; daarna doet hij vanzelf mee.
    vraag<R>(`select month, region_name, ${som} from ads_region_monthly where client_id=${k} and ${venster} and region_name is not null group by month, region_name limit 20000`),
  ]);

  const schemaPeriode = (r: R) => `${String(r.period_start).slice(0, 10)}..${String(r.period_end).slice(0, 10)}`;
  const rijen: SegmentRij[] = [
    ...acc.map((r) => metOpgeslagen(r, rij("account", "account", r))),
    ...camp.map((r) => metOpgeslagen(r, rij("campagne", r.campaign_name, r, { type: (r.campaign_type as string) ?? null }))),
    ...adg.map((r) => metOpgeslagen(r, rij("advertentiegroep", r.ad_group_name, r, { campagne: String(r.campaign_name) }))),
    ...st.map((r) => rij("zoekterm", r.search_term, r, { campagne: String(r.campaign_name) })),
    ...kw.map((r) => rij("zoekwoordtype", r.match_type, r)),
    ...cr.map((r) => metOpgeslagen(r, rij("advertentie", r.ad_id, r, { campagne: String(r.campaign_name) }))),
    ...dev.map((r) => metOpgeslagen(r, rij("apparaat", r.device, r, r.level === "campaign" ? { campagne: String(r.campaign_name) } : {}))),
    ...net.map((r) => rij("netwerk", r.network_type, r, { campagne: String(r.campaign_name) })),
    ...netAcc.map((r) => rij("netwerk", r.network_type, r)),
    ...aud.map((r) => rij("doelgroep", r.audience_name, r, { campagne: String(r.campaign_name) })),
    ...land.map((r) => metOpgeslagen(r, rij("land", r.country_code, r))),
    ...regio.map((r) => rij("regio", r.region_name, r)),
    ...dag.map((r) => rij("dag", r.day_of_week, r, { periode: schemaPeriode(r) })),
    ...dagCamp.map((r) => rij("dag", r.day_of_week, r, { periode: schemaPeriode(r), campagne: String(r.campaign_name) })),
  ];
  const impressieAandeel: ImpressieAandeelRij[] = is.map((r) => ({
    campagne: String(r.campaign_name), periode: m7(r.month),
    is: opt(r.search_impression_share), isBudget: opt(r.search_budget_lost_is), isRang: opt(r.search_rank_lost_is),
    benutting: opt(r.budget_utilization), dagbudget: opt(r.daily_budget),
  }));
  // ads_country_yoy: al berekend (in procenten) en zo aan het model gegeven.
  const YOY: Array<[string, Feit["metriek"]]> = [
    ["impressions_yoy_pct", "vertoningen"], ["clicks_yoy_pct", "klikken"], ["cost_yoy_pct", "kosten"],
    ["conversions_yoy_pct", "conversies"], ["conversions_value_yoy_pct", "waarde"], ["ctr_yoy_pct", "ctr"],
    ["avg_cpc_yoy_pct", "cpc"], ["conversion_rate_yoy_pct", "cvr"], ["roas_yoy_pct", "roas"], ["cost_per_conversion_yoy_pct", "cpa"],
  ];
  const opgeslagen: Feit[] = landYoy.flatMap((r) => YOY.filter(([kol]) => opt(r[kol]) !== null).map(([kol, metriek]) => ({
    soort: "percentage" as const, metriek, relatie: "yoy" as const, periode: m7(r.month), niveau: "land" as const,
    naam: String(r.country_code), waarde: Number(r[kol]), basis: "ads_country_yoy",
  })));
  const aantallen = { account: acc.length, campagnes: camp.length, advertentiegroepen: adg.length, zoektermen: st.length, zoekwoordtypes: kw.length, advertenties: cr.length, apparaten: dev.length, netwerken: net.length, doelgroepen: aud.length, landen: land.length, land_yoy: landYoy.length, impressieaandeel: is.length, schema_dagen: dag.length, regios: regio.length };
  return { rijen, impressieAandeel, opgeslagen, aantallen };
}

async function main(): Promise<void> {
  const data = await laad();
  const register = bouwFeitenregister({ focusMaand: maand!, rijen: data.rijen, impressieAandeel: data.impressieAandeel, opgeslagen: data.opgeslagen });
  const uitslag = controleerCijfers(tekst, register);
  const t = uitslag.telling;

  const regels = tekst.split("\n");
  const toon = (g: (typeof uitslag.getallen)[number]) => {
    const r = regels[g.getal.regel - 1] ?? "";
    const s = Math.max(0, g.getal.kolom - 50);
    const fragment = r.slice(s, s + 130).replace(/\s+/g, " ");
    const label = `metriek ${g.getal.metrieken?.join("/") ?? "?"}, relatie ${g.getal.relaties.join("/")}${g.getal.periodes ? `, periode ${g.getal.periodes.join("/")}` : ""}${g.getal.richting ? `, richting ${g.getal.richting > 0 ? "omhoog" : "omlaag"}` : ""}, entiteit ${g.getal.entiteiten.join(" | ") || "?"}`;
    return `  r.${g.getal.regel}  "${g.getal.tekst.trim()}"  [${label}]\n      ...${fragment}...` +
      (g.feit ? `\n      ${g.oordeel === "gevonden" ? "=" : "dichtstbij:"} ${feitLabel(g.feit)}${g.afwijking?.length ? `  (wijkt af: ${g.afwijking.join(", ")})` : ""}` : "");
  };

  console.log(`Cijfercontrole ${klant}, focusmaand ${maand} (${bestand})`);
  console.log(`Bronrijen: ${Object.entries(data.aantallen).map(([a, b]) => `${a} ${b}`).join(", ")}`);
  console.log(`Feitenregister: ${register.feiten.length} feiten, ${register.entiteiten.size} herkenbare entiteiten`);
  console.log("");
  console.log(`Getallen in de tekst: ${t.totaal}`);
  console.log(`  gevonden            ${t.gevonden}  (waarvan ${t.zwak} zwak: zonder metriek en entiteit in de tekst)`);
  console.log(`  verkeerd gelabeld   ${t.verkeerd_gelabeld}`);
  console.log(`  niet herleidbaar    ${t.niet_herleidbaar}`);
  console.log(`Niet getoetst, want een voorgestelde ingreep: ${t.voorstellen}${uitslag.voorstellen.length ? ` (${uitslag.voorstellen.map((v) => `r.${v.regel} "${v.tekst.trim()}"`).join(", ")})` : ""}`);
  console.log("");
  console.log("Valuta: het teken in de tekst wordt niet getoetst; de valuta van het account staat nog niet in de database.");
  console.log("");
  console.log("VERKEERD GELABELD (kandidaten voor het plafond getalfout; de beoordelaar bevestigt):");
  for (const g of uitslag.getallen.filter((x) => x.oordeel === "verkeerd_gelabeld")) console.log(toon(g));
  console.log("");
  console.log("NIET HERLEIDBAAR:");
  for (const g of uitslag.getallen.filter((x) => x.oordeel === "niet_herleidbaar")) console.log(toon(g));
  if (heeft("alles")) {
    console.log("");
    console.log("GEVONDEN:");
    for (const g of uitslag.getallen.filter((x) => x.oordeel === "gevonden")) console.log(toon(g) + (g.zwak ? "  [zwak]" : ""));
  }

  if (t.verkeerd_gelabeld > 0) {
    // Alleen ter illustratie van wat het plafond doet: de onderdelen beoordeelt een mens of de jury.
    const p = PLAFONDS.getalfout;
    const voorbeeld = beoordeelAnalyse({
      onderdelen: { diagnose: 10, volledigheid: 10, acties: 10, prioritering: 10, leesbaarheid: 10 },
      overschrijdingen: [{ soort: "getalfout", bewijs: `${t.verkeerd_gelabeld} verkeerd gelabelde getallen (cijfercontrole)` }],
    });
    console.log("");
    console.log(`Plafond: bevestigt de beoordelaar een van de verkeerd gelabelde getallen, dan is het eindcijfer hooguit ${p.max} (${p.omschrijving}); met alle onderdelen op 10 wordt dat ${voorbeeld.eind}.`);
  }

  const jsonUit = arg("json");
  if (jsonUit) {
    writeFileSync(jsonUit, JSON.stringify({ klant, maand, telling: t, getallen: uitslag.getallen }, null, 2));
    console.log(`\nJSON: ${jsonUit}`);
  }
  process.exit(heeft("streng") && t.verkeerd_gelabeld + t.niet_herleidbaar > 0 ? 1 : 0);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
