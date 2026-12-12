// De opslag van de uitsluitingszoekwoorden (lib/sync/uitsluitingen-opslag.ts, migratie 143): een gedeelde lijst één
// keer, de koppelingen apart, en voor elke lezer dezelfde uitgevouwen rijen als vroeger. Zonder 143 de oude vorm.
// Geen netwerk, geen database: FakeSupabase.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { FakeSupabase } from "../decision/__fake_supabase";
import { maakCheck } from "./__nep_api";
import { negativesToDbRows, type NegativeKeywordDbRow } from "../api/google-ads-negatives-transform";
import type { NegativeKeywordRow } from "../api/google-ads";
import { replaceBatch, vervangOokLeeg } from "./orchestrator";
import {
  compacteUitsluitingen, uitgevouwenUitsluitingen, schrijfUitsluitingen, opslagVorm, leesUitsluitingenInCampagnes,
  LIJSTKOPPELINGEN, UITSLUITINGEN_LEESNAAM, UITSLUITINGEN_OPSLAG,
} from "./uitsluitingen-opslag";

const { check, uitslag } = maakCheck();
const K = "gads-test";
const NU = "2026-12-11T08:20:00.000Z";

// Twee lijsten: "Merken" aan drie campagnes (vier termen), "Banen" aan één (twee termen); los op campagne en groep.
const lijst = (naam: string, campagnes: string[], termen: string[][]): NegativeKeywordRow[] =>
  campagnes.flatMap((c) => termen.map(([t, m]) => ({ level: "shared_set" as const, campaignName: c, adGroupName: "", listName: naam, keywordText: t, matchType: m })));
const ruw: NegativeKeywordRow[] = [
  ...lijst("Merken", ["Search A", "Search B", "PMax"], [["merk a", "PHRASE"], ["merk b", "EXACT"], ["merk c", "BROAD"], ["Merk D", "exact"]]),
  ...lijst("Banen", ["Search A"], [["vacature", "PHRASE"], ["baan", "PHRASE"]]),
  { level: "campaign", campaignName: "Search A", adGroupName: "", listName: "", keywordText: "gratis", matchType: "BROAD" },
  { level: "campaign", campaignName: "Search B", adGroupName: "", listName: "", keywordText: "gratis", matchType: "BROAD" },
  { level: "ad_group", campaignName: "Search A", adGroupName: "Groep 1", listName: "", keywordText: "tweedehands", matchType: "EXACT" },
];
const oud = negativesToDbRows(ruw, K, NU);
const zin = (rijen: readonly Record<string, unknown>[]) =>
  rijen.map((r) => [r.client_id, r.level, r.campaign_name, r.ad_group_name, r.list_name, r.keyword_text, r.match_type].join("|")).sort().join("\n");

// ── O1: compact is kleiner en vouwt terug tot precies de oude rijen ─────────
{
  check("O1 voorwaarde: de oude vorm heeft 3 x 4 + 2 + 3 = 17 rijen", oud.length === 17, String(oud.length));
  const { rijen, koppelingen } = compacteUitsluitingen(oud);
  check("O1 opslag: 3 los + 6 lijsttermen (elke term één keer)", rijen.length === 9, String(rijen.length));
  check("O1 een lijstterm draagt geen campagne", rijen.filter((r) => r.level === "shared_set").every((r) => r.campaign_name === "" && r.ad_group_name === ""));
  check("O1 koppelingen: Merken aan drie campagnes, Banen aan één", koppelingen.length === 4
    && koppelingen.filter((k) => k.list_name === "Merken").map((k) => k.campaign_name).sort().join(",") === "PMax,Search A,Search B",
    JSON.stringify(koppelingen));
  check("O1 de losse uitsluitingen ongewijzigd (ook dezelfde tekst in twee campagnes)",
    zin(rijen.filter((r) => r.level !== "shared_set") as unknown as Record<string, unknown>[]) === zin(oud.filter((r) => r.level !== "shared_set") as unknown as Record<string, unknown>[]));
  const terug = uitgevouwenUitsluitingen(rijen, koppelingen);
  check("O1 uitgevouwen = de oude rijen, rij voor rij", zin(terug as unknown as Record<string, unknown>[]) === zin(oud as unknown as Record<string, unknown>[]),
    zin(terug as unknown as Record<string, unknown>[]));
  check("O1 matchtype in hoofdletters blijft (negativesToDbRows)", terug.some((r) => r.keyword_text === "Merk D" && r.match_type === "EXACT"));
}

// ── O2: een lijst zonder koppeling geeft (zoals vroeger) geen rijen; de oude vorm blijft leesbaar ──
{
  const losseLijst: NegativeKeywordDbRow = { client_id: K, level: "shared_set", campaign_name: "", ad_group_name: "", list_name: "Los", keyword_text: "x", match_type: "EXACT", synced_at: NU };
  check("O2 een lijstterm zonder koppeling: in de view nergens", uitgevouwenUitsluitingen([losseLijst], []).length === 0);
  check("O2 rijen in de oude vorm (lijstrij met campagne) blijven in de view staan", uitgevouwenUitsluitingen(oud, []).length === oud.length);
  check("O2 een koppeling van een andere klant vouwt niet uit", uitgevouwenUitsluitingen([losseLijst], [{ client_id: "ander", list_name: "Los", campaign_name: "C" }]).length === 0);
}

const schrijf = { vervang: replaceBatch, vervangOokLeeg };

async function main() {
  // ── O3: met migratie 143 schrijft de sync compact, en raakt de leesnaam (de view) niet ──
  {
    const sb = new FakeSupabase();
    check("O3 vorm met de koppelingstabel: compact", (await opslagVorm(sb as never)) === "compact");
    const r = await schrijfUitsluitingen(sb as never, oud, K, schrijf);
    check("O3 het aantal is dat van de uitgevouwen rijen (de syncstatus telt als vroeger)", r.rijen === 17 && r.vorm === "compact" && r.opgeslagen === 9 && r.koppelingen === 4, JSON.stringify(r));
    check("O3 niets naar ads_negative_keywords geschreven (dat is met 143 de view)", (sb.tables[UITSLUITINGEN_LEESNAAM] ?? []).length === 0);
    const view = uitgevouwenUitsluitingen(sb.tables[UITSLUITINGEN_OPSLAG] ?? [], sb.tables[LIJSTKOPPELINGEN] ?? []);
    check("O3 de opslag door de view gelezen = de oude rijen", zin(view) === zin(oud as unknown as Record<string, unknown>[]));

    // Een volgende sync: Banen hangt nergens meer aan en is weg; Merken alleen nog aan Search A.
    const daarna = negativesToDbRows([
      ...lijst("Merken", ["Search A"], [["merk a", "PHRASE"]]),
      { level: "campaign", campaignName: "Search A", adGroupName: "", listName: "", keywordText: "gratis", matchType: "BROAD" },
    ], K, NU);
    await schrijfUitsluitingen(sb as never, daarna, K, schrijf);
    check("O3 vervangen, niet stapelen: de opslag is de nieuwe stand", (sb.tables[UITSLUITINGEN_OPSLAG] ?? []).filter((x) => x.client_id === K).length === 2);
    check("O3 de koppelingen ook vervangen", (sb.tables[LIJSTKOPPELINGEN] ?? []).filter((x) => x.client_id === K).map((x) => `${x.list_name}>${x.campaign_name}`).join(",") === "Merken>Search A",
      JSON.stringify(sb.tables[LIJSTKOPPELINGEN]));

    // Alleen nog losse uitsluitingen: geen lijsten = geen koppelingen (vervangOokLeeg), anders bleven oude lijsten in de view.
    await schrijfUitsluitingen(sb as never, negativesToDbRows([{ level: "campaign", campaignName: "Search A", adGroupName: "", listName: "", keywordText: "gratis", matchType: "BROAD" }], K, NU), K, schrijf);
    check("O3 geen lijsten meer: de koppelingen zijn leeg", (sb.tables[LIJSTKOPPELINGEN] ?? []).filter((x) => x.client_id === K).length === 0);

    // Niets binnengekregen (de ophaal gaf niets): de oude stand blijft, ook de koppelingen (zoals replaceBatch altijd deed).
    await schrijfUitsluitingen(sb as never, oud, K, schrijf);
    await schrijfUitsluitingen(sb as never, [], K, schrijf);
    check("O3 nul rijen: opslag en koppelingen blijven staan", (sb.tables[UITSLUITINGEN_OPSLAG] ?? []).length === 9 && (sb.tables[LIJSTKOPPELINGEN] ?? []).length === 4);

    // Een andere klant blijft buiten schot.
    sb.seed(UITSLUITINGEN_OPSLAG, [{ client_id: "ander", level: "campaign", campaign_name: "X", ad_group_name: "", list_name: "", keyword_text: "y", match_type: "EXACT", synced_at: NU }]);
    sb.seed(LIJSTKOPPELINGEN, [{ client_id: "ander", list_name: "L", campaign_name: "X", synced_at: NU }]);
    await schrijfUitsluitingen(sb as never, oud, K, schrijf);
    check("O3 een andere klant houdt zijn rijen en koppelingen", (sb.tables[UITSLUITINGEN_OPSLAG] ?? []).some((x) => x.client_id === "ander") && (sb.tables[LIJSTKOPPELINGEN] ?? []).some((x) => x.client_id === "ander"));
  }

  // ── O4: zonder migratie 143 de oude vorm, uitgevouwen in ads_negative_keywords ──
  {
    const sb = new FakeSupabase();
    sb.faalOp(LIJSTKOPPELINGEN, "Could not find the table 'public.ads_negative_list_links' in the schema cache");
    const r = await schrijfUitsluitingen(sb as never, oud, K, schrijf);
    check("O4 zonder 143: uitgevouwen", r.vorm === "uitgevouwen" && r.rijen === 17);
    check("O4 de rijen staan in ads_negative_keywords zoals vroeger", zin(sb.tables[UITSLUITINGEN_LEESNAAM] ?? []) === zin(oud as unknown as Record<string, unknown>[]));
    check("O4 de opslagtabel niet aangeraakt", (sb.tables[UITSLUITINGEN_OPSLAG] ?? []).length === 0);
    const sb2 = new FakeSupabase();
    sb2.faalOp(LIJSTKOPPELINGEN, 'relation "ads_negative_list_links" does not exist');
    check("O4 ook de Postgres-melding (42P01) telt als 'niet gedraaid'", (await opslagVorm(sb2 as never)) === "uitgevouwen");
  }

  // ── O5: een andere fout bij de vormvraag gooit; er wordt niets geschreven ──
  {
    const sb = new FakeSupabase();
    sb.faalOp(LIJSTKOPPELINGEN, "permission denied for table ads_negative_list_links");
    let fout = "";
    try { await schrijfUitsluitingen(sb as never, oud, K, schrijf); } catch (e) { fout = e instanceof Error ? e.message : String(e); }
    check("O5 gooit met de reden", /vorm van de uitsluitingen onbekend/.test(fout), fout);
    check("O5 niets geschreven, in geen van beide vormen", (sb.tables[UITSLUITINGEN_LEESNAAM] ?? []).length === 0 && (sb.tables[UITSLUITINGEN_OPSLAG] ?? []).length === 0);
  }

  // ── O6: de migratie ─────────────────────────────────────────────────────
  {
    const sql = readFileSync(new URL("../../scripts/migrations/143_uitsluitingen_compact.sql", import.meta.url), "utf8");
    const code = sql.split("\n").filter((l) => !l.trim().startsWith("--")).join("\n");
    check("O6 GEDRAAID in de kop (12 december 2026)", /STATUS: GEDRAAID op 12 december 2026/.test(sql));
    check("O6 telling vooraf en achteraf in de kop", /TELLING VOORAF EN ACHTERAF/.test(sql) && /496\.235/.test(sql) && /252\.782/.test(sql) && /53\.311/.test(sql));
    check("O6 idempotent: alleen als ads_negative_keywords nog een tabel is", /c\.relkind = 'r'/.test(code) && /create table if not exists ads_negative_keywords_opslag/.test(code)
      && /create table if not exists ads_negative_list_links/.test(code) && /create or replace view ads_negative_keywords/.test(code));
    check("O6 vergelijkt per klant vóór het weggooien, en breekt af bij verschil",
      code.indexOf("raise exception '143: de uitvouwing") > 0 && code.indexOf("raise exception '143: de uitvouwing") < code.indexOf("drop table ads_negative_keywords;"));
    check("O6 controleert de view achteraf tegen vooraf", /if achteraf <> vooraf then\s+raise exception/.test(code));
    // Review 11 december 2026: de nachtsync draait elk uur; zonder lock zagen telling, kopie, vergelijking en drop elk een
    // ander moment (READ COMMITTED). Lock vóór de telling vooraf, met een lock_timeout (ook de drop wacht dan niet eeuwig).
    const lockPos = code.indexOf("lock table ads_negative_keywords in share row exclusive mode;");
    check("O6 lock_timeout vóór het DO-blok, binnen de transactie", /begin;\s+(?:[^\n]*\n)*?set local lock_timeout = '10s';\s+do \$\$/.test(code));
    check("O6 lock (SHARE ROW EXCLUSIVE) na de relkind-controle en vóór de telling vooraf en de eerste kopie",
      lockPos > code.indexOf("c.relkind = 'r'") && lockPos < code.indexOf("select count(*) into vooraf") && lockPos < code.indexOf("insert into ads_negative_keywords_opslag"));
    check("O6 de kop: alleen draaien zonder lopende sync, met de controle-SELECT", /select count\(\*\) from sync_runs where status = 'running'/.test(sql));
    // De terugweg zet de tabel van 022 terug: check, not null, defaults (like ... including all), rechten zoals de heenweg.
    const terug = sql.slice(sql.indexOf("-- TERUGWEG"), sql.indexOf("\nbegin;"));
    check("O6 terugweg: like ... including all (check, not null, defaults, sleutel)", /create table ads_negative_keywords_terug \(like ads_negative_keywords_opslag including all\)/.test(terug)
      && !/create table ads_negative_keywords_terug as select/.test(terug));
    check("O6 terugweg: revoke anon en authenticated, grant service_role, RLS aan, lock met timeout",
      /revoke all on ads_negative_keywords from anon, authenticated/.test(terug) && /grant select, insert, update, delete on ads_negative_keywords to service_role/.test(terug)
      && /enable row level security/.test(terug) && /set local lock_timeout/.test(terug) && /lock table ads_negative_keywords_opslag, ads_negative_list_links/.test(terug));
    check("O6 de kop: verse en stabiele omvang, en de andere tabellen (lucht, geen stapeling)",
      /direct na de migratie/.test(sql) && /stabiel na een paar weken omloop/.test(sql) && /NERGENS STAPELING/.test(sql) && /vacuum \(full, analyze\) fact_dimension;/.test(sql)
      && !/^\s*vacuum/im.test(code));
    check("O6 de kop telt count(*) en noemt de schatting apart; synced_at per klant, geen 'laatste syncdag'",
      /496\.235 rijen\s*\n?--\s*\(count\(\*\); n_live_tup schat 491\.235\)/.test(sql) && !/alle synced_at van de laatste syncdag/.test(sql));
    check("O6 de view leest als de aanroeper; anon en authenticated niets", /with \(security_invoker = true\)/.test(code)
      && /revoke all on ads_negative_keywords from anon, authenticated/.test(code)
      && /revoke all on ads_negative_keywords_opslag from anon, authenticated/.test(code) && /revoke all on ads_negative_list_links from anon, authenticated/.test(code)
      && /alter table ads_negative_keywords_opslag enable row level security/.test(code) && /alter table ads_negative_list_links enable row level security/.test(code));
    // De view heeft precies de kolommen van de tabel van 022, in dezelfde volgorde: lezers (en functie 133) merken niets.
    const m022 = readFileSync(new URL("../../scripts/migrations/022_negative_keywords.sql", import.meta.url), "utf8");
    const kolommen022 = [...m022.matchAll(/^\s{2}(\w+)\s+(?:text|timestamptz)\b/gm)].map((x) => x[1]);
    const view = code.slice(code.indexOf("create or replace view ads_negative_keywords"));
    const selects = [...view.matchAll(/select ([^\n]+)\n\s+from/g)].slice(0, 2).map((x) => x[1].split(",").map((c) => c.trim().replace(/^\w+\./, "")));
    check("O6 voorwaarde: de kolommen van 022 gelezen", kolommen022.join(",") === "client_id,level,campaign_name,ad_group_name,list_name,keyword_text,match_type,synced_at", kolommen022.join(","));
    check("O6 beide delen van de view hebben de kolommen van 022", selects.length === 2 && selects.every((s) => s.join(",") === kolommen022.join(",")), JSON.stringify(selects));
    check("O6 de lijsttermen alleen via de koppeling uitgevouwen", /join ads_negative_list_links l on l\.client_id = k\.client_id and l\.list_name = k\.list_name/.test(view));
    // Functie 133 (een SQL-functie, naam bij het draaien opgezocht) leest alleen kolommen die de view heeft.
    const m133 = readFileSync(new URL("../../scripts/migrations/133_uitsluitingen_inventaris.sql", import.meta.url), "utf8");
    const gebruikt = [...new Set([...m133.matchAll(/\bk\.(\w+)/g)].map((x) => x[1]))];
    check("O6 functie 133 leest alleen kolommen van de view", gebruikt.length > 0 && gebruikt.every((c) => kolommen022.includes(c)), gebruikt.join(","));
    check("O6 functie 133 leest de naam die de view krijgt", /from ads_negative_keywords k\b/.test(m133));
  }

  // ── O7: geen lezer buiten uitsluitingen-opslag.ts leest de opslag of de koppelingen rechtstreeks ──
  {
    const wortel = new URL("../..", import.meta.url).pathname;
    const bestanden: string[] = [];
    const loop = (d: string) => {
      for (const n of readdirSync(d)) {
        if (n === "node_modules" || n.startsWith(".")) continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) loop(p);
        else if (/\.(ts|tsx|mjs)$/.test(n) && !n.startsWith("__")) bestanden.push(p);
      }
    };
    for (const d of ["app", "lib", "components"]) loop(join(wortel, d));
    // De tijdregels van de terugtest (lib/terugtest/tijdgrens.ts) noemen ze ook: de lezer voor de conflictdetector leest de
    // opslag rechtstreeks (O8), en in een terugtest gaat die lezing langs de tijdregel van elke tabel.
    const buiten = bestanden.filter((p) => !p.endsWith("lib/sync/uitsluitingen-opslag.ts") && !p.endsWith("lib/terugtest/tijdgrens.ts"))
      .filter((p) => /ads_negative_keywords_opslag|ads_negative_list_links/.test(readFileSync(p, "utf8")))
      .map((p) => relative(wortel, p));
    check("O7 de opslagnamen staan alleen in uitsluitingen-opslag.ts (en de tijdregels)", buiten.length === 0, buiten.join(", "));
    const orch = readFileSync(join(wortel, "lib/sync/orchestrator.ts"), "utf8");
    check("O7 de sync schrijft via schrijfUitsluitingen, niet meer met replaceBatch op de tabel", /schrijfUitsluitingen\(supabase,/.test(orch)
      && !/replaceBatch\(supabase, "ads_negative_keywords"/.test(orch));
  }

  // ── O8: de maandroute leest gepagineerd, in de campagnes met zoekwoorden, ook de lijsten (review 11 december 2026) ──
  {
    const zonderKlant = (rijen: readonly Record<string, unknown>[]) => zin(rijen.map((r) => ({ ...r, client_id: K })));
    // Veel losse rijen in Search A (boven een pagina van 1.000), plus de lijsten van de vaste set.
    const veel = negativesToDbRows([
      ...ruw,
      ...Array.from({ length: 2300 }, (_, i) => ({ level: "campaign" as const, campaignName: "Search A", adGroupName: "", listName: "", keywordText: `los ${String(i).padStart(4, "0")}`, matchType: "BROAD" })),
    ], K, NU);
    const verwacht = (campagnes: string[]) => zin(veel.filter((r) => campagnes.includes(r.campaign_name)) as unknown as Record<string, unknown>[]);

    const compact = new FakeSupabase();
    await schrijfUitsluitingen(compact as never, veel, K, schrijf);
    const c = await leesUitsluitingenInCampagnes(compact as never, K, ["Search A", "PMax"]);
    check("O8 met 143: alle rijen van de campagnes, voorbij de eerste pagina, met de lijsten uitgevouwen",
      !c.afgekapt && zonderKlant(c.rijen as unknown as Record<string, unknown>[]) === verwacht(["Search A", "PMax"]), `${c.rijen.length} rijen`);
    check("O8 met 143: de gedeelde lijsten zitten erin (vroeger nooit, bij 1.000 losse rijen eerst)", c.rijen.filter((r) => r.level === "shared_set").length === 4 * 2 + 2);
    check("O8 met 143: een campagne zonder zoekwoorden (Search B) niet", !c.rijen.some((r) => r.campaign_name === "Search B"));

    const oudeVorm = new FakeSupabase();
    oudeVorm.faalOp(LIJSTKOPPELINGEN, "Could not find the table 'public.ads_negative_list_links' in the schema cache");
    await schrijfUitsluitingen(oudeVorm as never, veel, K, schrijf);
    const u = await leesUitsluitingenInCampagnes(oudeVorm as never, K, ["Search A", "PMax"]);
    check("O8 zonder 143: dezelfde rijen uit de tabel", !u.afgekapt && zonderKlant(u.rijen as unknown as Record<string, unknown>[]) === verwacht(["Search A", "PMax"]), `${u.rijen.length} rijen`);

    const p = await leesUitsluitingenInCampagnes(compact as never, K, ["Search A"], 1500);
    check("O8 het plafond: afgekapt gemeld, niet meer dan het plafond", p.afgekapt && p.rijen.length === 1500, `${p.rijen.length} ${p.afgekapt}`);
    const leeg = await leesUitsluitingenInCampagnes(compact as never, K, []);
    check("O8 geen campagnes: geen rijen", leeg.rijen.length === 0 && !leeg.afgekapt);

    const route = readFileSync(new URL("../../app/api/analysis/monthly/route.ts", import.meta.url), "utf8");
    check("O8 de maandroute gebruikt de gepagineerde lezer, niet meer één ongepagineerde select",
      /leesUitsluitingenInCampagnes\(supabase, clientId,/.test(route) && !/from\("ads_negative_keywords"\)\s*\.select\("level, campaign_name/.test(route) && /negatives: negativesRes\.rijen/.test(route));
  }

  const { passed, failed } = uitslag();
  console.log(`\nuitsluitingen-opslag: ${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main().catch((e: unknown) => { console.error(e); process.exit(1); });
