// De cijferpoort van de maandanalyse op een opgeslagen analyse. ALLEEN LEZEN: alleen SELECT met LIMIT,
// geen model, geen Google. Gestart door scripts/poort-op-bestand.mjs; uitleg daar.
//
// Het blad wordt gebouwd uit dezelfde tabellen en vensters als app/api/analysis/monthly/route.ts
// (de advertenties, doelgroepen, netwerken en producten met dezelfde limiet en dus dezelfde
// afkapping). Het is een benadering van het blad van die run: de data kan sindsdien opnieuw gesynct zijn.

import { readFileSync, writeFileSync } from "node:fs";
import { leesMaandrun, maandPlus, feitLabel, type MaandrunDeel, type Niveau } from "../../lib/eval/cijfercontrole";
import { bouwFeitenblad, type Afkapping, type FeitenInvoer } from "../../lib/analysis/maand-v3/feitenblad";
import { contextVanActie, contextVanBevinding, toetsTekst, type TekstContext, type ZinUitslag } from "../../lib/analysis/maand-v3/cijferpoort";
import type { FeitenBlad } from "../../lib/analysis/maand-v3/feitenblad";
import { aggregateAdGroups } from "../../lib/analysis/aggregate-adgroups";
import { analyseerMaandreeks, type MaandbronRij } from "../../lib/analysis/maandreeks";
import { campagneStrategieen } from "../../lib/analysis/actiepoort";
import { normaliseerValuta } from "../../lib/format/bedrag";
import { valutaDoorConstructie, VALUTA_TERUGVAL } from "../../lib/tenancy/klant-valuta";
import { MAX_RIJEN_MAANDBRON } from "../../lib/analysis/maand-v3/bronnen-laden";

/** De laatste dag van "JJJJ-MM". */
const laatsteDag = (m: string): string => new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10);

const argv = process.argv.slice(2);
const arg = (naam: string): string | null => {
  const i = argv.indexOf(`--${naam}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};

const bestand = arg("bestand");
if (!bestand) {
  console.error("Gebruik: node scripts/poort-op-bestand.mjs --bestand <monthly.json|analyse.md> [--klant gads-...] [--maand JJJJ-MM] [--valuta USD] [--uit pad]");
  process.exit(2);
}
const uitPad = arg("uit");
if (uitPad && /(^|\/)(app|lib|components|scripts|docs)\//.test(uitPad) && !uitPad.startsWith("/tmp/")) {
  console.error("--uit wijst in de repo; de uitvoer bevat zinnen van de klant. Kies een pad buiten de repo.");
  process.exit(2);
}
const inhoud = readFileSync(bestand, "utf8");
let delen: MaandrunDeel[] = [{ naam: "tekst", tekst: inhoud }];
let klant = arg("klant");
let maand = arg("maand");
if (bestand.endsWith(".json")) {
  const run = leesMaandrun(JSON.parse(inhoud));
  delen = run.delen;
  klant ??= run.klant;
  maand ??= run.focusMaand;
}
if (!klant || !/^[a-z0-9_-]+$/i.test(klant)) { console.error("Geef --klant (een client_id) of een monthly.json met clientId."); process.exit(2); }
if (!maand || !/^\d{4}-\d{2}$/.test(maand)) { console.error("Geef --maand JJJJ-MM of een monthly.json met period.end."); process.exit(2); }

type R = Record<string, unknown>;

/** De tekstvelden van een stap: een stapuitvoer is JSON; anders de hele tekst. */
function tekstvelden(tekst: string, blad: FeitenBlad): Array<{ veld: string; tekst: string; context?: TekstContext }> {
  try {
    const o = JSON.parse(tekst) as R;
    const uit: Array<{ veld: string; tekst: string; context?: TekstContext }> = [];
    const voeg = (veld: string, v: unknown, context?: TekstContext) => { if (typeof v === "string" && v.trim()) uit.push({ veld, tekst: v, context }); };
    voeg("narrative", o.narrative);
    voeg("step_conclusion", o.step_conclusion);
    (Array.isArray(o.log_entries) ? o.log_entries : []).forEach((l, i) => voeg(`log ${i + 1}`, l));
    // Met de context van pasCijferpoortToe zelf: de oorzaak van een bevinding hoort bij zijn entiteit (of bij een object
    // dat het blad niet kent), een actie bij haar campagne. Een eigen benadering liet hier de regel "accountcijfer bij
    // een object" ongemoeid (review 11 december).
    (Array.isArray(o.top_3_findings) ? o.top_3_findings as R[] : []).forEach((f, i) => voeg(`bevinding ${i + 1}`, f.cause, contextVanBevinding({ entity_type: String(f.entity_type ?? ""), entity_name: String(f.entity_name ?? "") } as never, blad)));
    (Array.isArray(o.actions) ? o.actions as R[] : []).forEach((a, i) => { const c = contextVanActie(a.campagne, blad); voeg(`actie ${i + 1}`, a.actie, c); voeg(`impact ${i + 1}`, a.verwachte_impact, c); });
    if (uit.length > 0) return uit;
  } catch { /* geen JSON: de hele tekst */ }
  return [{ veld: "tekst", tekst }];
}

async function main(): Promise<void> {
  const { sql } = (await import("../supabase-sql.mjs")) as { sql: (q: string) => Promise<unknown> };
  const vraag = async (q: string): Promise<R[]> => {
    const r = await sql(q);
    if (!Array.isArray(r)) throw new Error(`Onverwacht antwoord: ${String(r).slice(0, 200)}`);
    return r as R[];
  };
  const k = `'${klant}'`;
  const m = (n: number) => `'${maandPlus(maand!, n)}-01'`;
  const venster = (van: number) => `month >= ${m(van)} and month <= '${maand}-01'`;
  const [account, campagnes, meta, groepen, termen, zoekwoorden, advertenties, doelgroepen, apparaten, netwerken, landen, schema, is, producten, valutaRij, weken, actieMaanden] = await Promise.all([
    vraag(`select * from ads_account_monthly where client_id=${k} and ${venster(-13)} order by month limit 100`),
    vraag(`select * from ads_campaign_monthly where client_id=${k} and ${venster(-13)} order by month limit 20000`),
    vraag(`select * from ads_campaign_metadata where client_id=${k} limit 5000`),
    vraag(`select * from ads_adgroup_monthly where client_id=${k} and ${venster(-13)} order by month, id limit 25000`),
    vraag(`select month, search_term, campaign_name, cost, conversions, clicks, impressions from ads_search_terms_monthly where client_id=${k} and ${venster(-1)} limit 20000`),
    vraag(`select * from ads_keyword_performance_monthly where client_id=${k} and ${venster(-3)} order by month, id limit 25000`),
    vraag(`select * from ads_creative_performance where client_id=${k} and ${venster(-3)} order by impressions desc limit 100`),
    vraag(`select * from ads_audience_performance_monthly where client_id=${k} and ${venster(-3)} order by cost desc limit 100`),
    // Zoals de lezers van de route (bronnen-laden.ts, ronde 3): apparaten alleen van het account, het uurschema alleen
    // als zijn venster in de focusmaand valt, de producten allemaal (tot het plafond van de lezer).
    vraag(`select * from ads_device_performance_monthly where client_id=${k} and level='account' and ${venster(-3)} order by month, id limit 5000`),
    vraag(`select * from ads_network_performance_monthly where client_id=${k} and ${venster(-3)} order by cost desc limit 100`),
    vraag(`select * from ads_country_monthly where client_id=${k} and ${venster(-6)} order by month limit 5000`),
    vraag(`select * from ads_ad_schedule_performance where client_id=${k} and period_start >= '${maand}-01' and period_end <= '${laatsteDag(maand!)}' limit 10000`),
    vraag(`select * from ads_campaign_impression_share where client_id=${k} and ${venster(-6)} order by month limit 5000`),
    vraag(`select * from ads_product_performance_monthly where client_id=${k} and ${venster(-3)} order by month, id limit ${MAX_RIJEN_MAANDBRON}`),
    vraag(`select currency from accounts where client_id=${k} limit 1`),
    // Ronde 3: de weken van het account (laadAccountWeken) en de conversieacties per maand (de piekweek).
    vraag(`select week_start, cost, conversions, conversions_value, clicks, impressions from ads_account_weekly where client_id=${k} and week_start >= ${m(-2)} and week_start <= '${laatsteDag(maand!)}'::date - 6 order by week_start limit 1000`),
    vraag(`select * from ads_conversion_action_monthly where client_id=${k} and ${venster(-13)} order by month limit 25000`),
  ]);
  // Zoals de route (leesKlantValuta): de bekende valuta, anders de constructie, anders de terugval.
  const valuta = normaliseerValuta(arg("valuta")) ?? normaliseerValuta(valutaRij[0]?.currency) ?? valutaDoorConstructie(klant!) ?? VALUTA_TERUGVAL;
  const afgekapt: Partial<Record<Niveau, Afkapping>> = {};
  const limiet = (niveau: Niveau, bron: string, rijen: R[], n: number) => { if (rijen.length >= n) afgekapt[niveau] = { bron, geladen: rijen.length, limiet: n }; };
  limiet("advertentie", "ads_creative_performance", advertenties, 100);
  limiet("doelgroep", "ads_audience_performance_monthly", doelgroepen, 100);
  limiet("netwerk", "ads_network_performance_monthly", netwerken, 100);
  limiet("product", "ads_product_performance_monthly", producten, MAX_RIJEN_MAANDBRON);
  const invoer: FeitenInvoer = {
    focusMaand: maand!, valuta, account, campagnes, campagneMeta: meta, advertentiegroepen: groepen, zoektermen: termen, zoekwoorden,
    advertenties, apparaten, netwerken, doelgroepen, landen, schema, impressieAandeel: is, producten, afgekapt, weken, conversieactieMaanden: actieMaanden,
    advertentiegroepAggregatie: aggregateAdGroups(groepen as never[], []).ad_group_details,
    biedstrategieen: campagneStrategieen(meta, is, maand!),
    maandreeks: analyseerMaandreeks(account as MaandbronRij[], maand!),
  };
  const blad = bouwFeitenblad(invoer);

  const regels: string[] = [];
  const telling = { zinnen: 0, goed: 0, hersteld: 0, weg: 0 };
  const perRegel = new Map<string, number>();
  for (const deel of delen) {
    for (const veld of tekstvelden(deel.tekst, blad)) {
      const u = toetsTekst(veld.tekst, blad, veld.context ?? {});
      for (const z of u.zinnen) {
        telling.zinnen += 1;
        telling[z.uitkomst] += 1;
        if (z.uitkomst === "goed") continue;
        for (const f of z.fouten) perRegel.set(f.regel, (perRegel.get(f.regel) ?? 0) + 1);
        regels.push(beschrijf(deel.naam, veld.veld, z));
      }
    }
  }

  function beschrijf(deel: string, veld: string, z: ZinUitslag): string {
    const fouten = z.fouten.map((f) => {
      const feit = f.feitId ? blad.perId.get(f.feitId) : undefined;
      return `    - ${f.regel}${f.getal ? ` "${f.getal}"` : ""}: ${f.uitleg}${feit ? `\n      dichtstbij: {${feit.id}} ${feitLabel(feit)} = ${feit.waarde}` : ""}`;
    });
    return [`- [${z.uitkomst.toUpperCase()}] ${deel} / ${veld}`, `    zin: ${z.zin.replace(/\s+/g, " ")}`, ...(z.nieuw ? [`    wordt: ${z.nieuw.replace(/\s+/g, " ")}`] : []), ...fouten, ""].join("\n");
  }

  const kop = [
    `Cijferpoort op ${bestand} (${klant}, ${maand}, valuta ${valuta ?? "onbekend"})`,
    `Feitenblad: ${blad.feiten.length} feiten, ${blad.lijsten.length} ranglijsten; afgekapt: ${Object.keys(afgekapt).join(", ") || "niets"}; inconsistent: ${blad.inconsistenties.length ? blad.inconsistenties.join("; ") : "nee"}`,
    `Zinnen: ${telling.zinnen}, goed ${telling.goed}, hersteld ${telling.hersteld}, weg ${telling.weg}`,
    `Per regel: ${[...perRegel.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} ${n}`).join(", ") || "geen"}`,
  ];
  console.log(kop.join("\n"));
  if (uitPad) {
    writeFileSync(uitPad, `${kop.join("\n")}\n\n${regels.join("\n")}`);
    console.log(`Per zin (met de zinnen van de klant): ${uitPad}`);
  } else {
    console.log("Geef --uit <pad buiten de repo> voor de zinnen per regel (ze bevatten klantdata).");
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
