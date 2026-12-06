// Test: de inventaris van upserts met onConflict, en het oordeel over een unieke sleutel
// (lib/data-access/upsert-sleutels.ts). Geen database: de poort zelf is scripts/check-upsert-sleutels.mjs.
// Draaien: tsx lib/data-access/__upsert_sleutels_test.ts
//
// De inzet: de poort is zo goed als de inventaris. Mist de lezer een upsert (een nieuwe schrijfwijze,
// een constante uit een ander bestand), dan staat de poort groen terwijl die upsert met 42P10 faalt.
// Daarom hier ook de hele codebase: elke upsert herleid of verklaard, en elk bestand met onConflict
// levert minstens één vondst op.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import {
  vindUpserts, inventaris, passendeIndex, beoordeelDoel, zonderCommentaar, objectConstante,
  type UniekeIndex, type Tabelinfo,
} from "./upsert-sleutels";
import { FEITENTABELLEN } from "./feitentabellen";
import { WRITABLE_TABLES } from "./write-policy";
import { DAG_SLEUTELS } from "../sync/google-dagen";
import { META_DAILY_CONFLICT } from "../meta/rows";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const geen = new Map<string, string>();
const doelenVan = (bestand: string, tekst: string, constanten = geen) =>
  vindUpserts(bestand, tekst, constanten, FEITENTABELLEN).flatMap((v) => v.doelen.map((d) => `${d.tabel}|${d.kolommen}`));

// ── 1. De lezer, op losse stukjes ──────────────────────────────────────────

check("letterlijk, over meerdere regels",
  doelenVan("a.ts", `await supabase\n  .from("t1")\n  .upsert(rijen, {\n    onConflict: "a,b",\n    ignoreDuplicates: false,\n  });`).join() === "t1|a,b");
check("komma's in de kolomlijst breken de uitdrukking niet",
  doelenVan("a.ts", `db.from("t").upsert(r, { onConflict: "client_id,month,x" })`).join() === "t|client_id,month,x");
check("commentaar telt niet",
  doelenVan("a.ts", `// db.from("t").upsert(r, { onConflict: "a" })\n/* .from("u").upsert(r, { onConflict: "b" }) */`).length === 0);
check("zonderCommentaar houdt de regelnummers",
  zonderCommentaar("a // x\n/* y\n z */ b").split("\n").length === 3);
check("een string met // is geen commentaar",
  doelenVan("a.ts", `db.from("t").upsert({ url: "https://x" }, { onConflict: "a" })`).join() === "t|a");
check("zonder onConflict geen vondst (botst op de primaire sleutel)",
  vindUpserts("a.ts", `db.from("t").upsert({ a: 1 })`, geen, FEITENTABELLEN).length === 0);
check("constante uit hetzelfde bestand",
  doelenVan("a.ts", `const K = "a,b";\nsb.from("t").upsert(r, { onConflict: K })`).join() === "t|a,b");
check("geëxporteerde constante uit een ander bestand",
  doelenVan("a.ts", `sb.from(T).upsert(r, { onConflict: K })`, new Map([["T", "tabel"], ["K", "x,y"]])).join() === "tabel|x,y");
check("schrijftabel() wordt de fysieke tabel",
  doelenVan("a.ts", `upsertBatch(supabase, schrijftabel("ads_account_monthly"), rijen, "client_id,month")`).join() === "ads_account_monthly_legacy|client_id,month");
check("de definitie van een hulpje is geen aanroep",
  vindUpserts("a.ts", `export async function upsertBatch(supabase, table, rows, conflictColumns) {}`, geen, FEITENTABELLEN).length === 0);
check("appendBatch met clientId als vijfde argument",
  doelenVan("a.ts", `appendBatch(supabase, "t", rijen, "a,b", clientId)`).join() === "t|a,b");
check("een losse upsert( zonder ctx is niet de Microsoft-upsert",
  vindUpserts("a.ts", `upsert(rows, "x", "y", "z")`, geen, FEITENTABELLEN).length === 0);
check("OBJ[x] als tabel: alle waarden van het object",
  doelenVan("a.ts", `const LT = { a: schrijftabel("meta_account_daily"), b: "meta_adset_daily" };\nctx.supabase.from(LT[level]).upsert(d, { onConflict: "k" })`).sort().join()
    === "meta_account_daily_legacy|k,meta_adset_daily|k");
check("tabel + OBJ[tabel]: de paren van het object",
  doelenVan("a.ts", `const S = { t1: "a", t2: "a,b" } as const;\nschrijf: (tabel, rijen) => upsertBatch(supabase, tabel, rijen, S[tabel])`).sort().join() === "t1|a,t2|a,b");
{
  const v = vindUpserts("r.ts", `const from = admin.from(table);\nconst x = await from.upsert(rows, p ? { onConflict: p.conflictTarget } : undefined);`, geen, FEITENTABELLEN);
  check("ontvanger die aan .from() gebonden is", v.length === 1 && v[0].tabelExpr === "table" && v[0].kolommenExpr === "p.conflictTarget" && v[0].doelen.length === 0,
    JSON.stringify(v));
}
// Wat de lezer niet kan herleiden, mag hij niet stil overslaan: dan staat de poort groen terwijl die
// upsert met 42P10 faalt. Elke vorm hieronder moet een vondst zonder doelen zijn, dus onverklaard.
{
  const onherleidbaar: [string, string][] = [
    ["template met ${...}", "db.from(\"t1\").upsert(rows, { onConflict: `client_id,${kolom}` })"],
    ["opties in een variabele", "const opts = { onConflict: \"a,b\" };\ndb.from(\"t2\").upsert(rows, opts)"],
    ["opties als spread", "db.from(\"t3\").upsert(rows, { ...OPTS })"],
    ["onConflict als aanroep", "db.from(\"t4\").upsert(rows, { onConflict: [\"a\", \"b\"].join(\",\") })"],
    ["twee takken met een ander doel", "db.from(\"t5\").upsert(rows, p ? { onConflict: \"a\" } : { onConflict: \"b\" })"],
  ];
  for (const [naam, code] of onherleidbaar) {
    const v = vindUpserts("a.ts", code, geen, FEITENTABELLEN);
    check(`onherleidbaar wordt een vondst zonder doelen: ${naam}`, v.length === 1 && v[0].doelen.length === 0, JSON.stringify(v));
    const inv = inventaris(new Map([["a.ts", code]]), []);
    check(`onherleidbaar is onverklaard: ${naam}`, inv.onverklaard.length === 1, JSON.stringify(inv.onverklaard));
  }
}
check("template zonder ${...} is gewoon letterlijk",
  doelenVan("a.ts", "db.from(\"t\").upsert(r, { onConflict: `a,b` })").join() === "t|a,b");
check("letterlijk object met spread en onConflict: de onConflict telt",
  doelenVan("a.ts", `db.from("t").upsert(r, { ...BASIS, onConflict: "a" })`).join() === "t|a");
check("letterlijk object zonder onConflict en zonder spread: geen vondst",
  vindUpserts("a.ts", `db.from("t").upsert(r, { ignoreDuplicates: true })`, geen, FEITENTABELLEN).length === 0);
check("ternair met undefined als andere tak: de onConflict telt",
  doelenVan("a.ts", `db.from("t").upsert(r, p ? { onConflict: "a,b" } : undefined)`).join() === "t|a,b");
check("?? en ?. zijn geen ternair",
  vindUpserts("a.ts", `db.from("t").upsert(r, x?.opties ?? DEFAULT)`, geen, FEITENTABELLEN).map((v) => v.doelen.length).join() === "0");

check("objectConstante leest FEITENTABELLEN zoals hij is",
  JSON.stringify(Object.fromEntries(objectConstante(readFileSync("lib/data-access/feitentabellen.ts", "utf8"), "FEITENTABELLEN", {}) ?? []))
    === JSON.stringify(FEITENTABELLEN));

// ── 2. De hele codebase ────────────────────────────────────────────────────

function loop(dir: string, uit: string[] = []): string[] {
  for (const naam of readdirSync(dir)) {
    if (naam === "node_modules" || naam === ".next" || naam.startsWith(".")) continue;
    const pad = join(dir, naam);
    if (statSync(pad).isDirectory()) loop(pad, uit);
    else if (/\.(ts|tsx|mjs)$/.test(naam) && !naam.endsWith(".d.ts") && !naam.startsWith("__") && !naam.includes(".test.")) uit.push(pad);
  }
  return uit;
}
const bron = new Map(["app", "lib", "scripts", "components"].flatMap((d) => loop(d)).map((p) => [relative(".", p), readFileSync(p, "utf8")]));
const inv = inventaris(bron);
const heeft = (tabel: string, kolommen: string) => inv.doelen.some((d) => d.tabel === tabel && d.kolommen === kolommen);

check("elke upsert herleid of in DYNAMISCHE_PLEKKEN", inv.onverklaard.length === 0,
  inv.onverklaard.map((v) => `${v.bestand}:${v.regel} ${v.tabelExpr} / ${v.kolommenExpr}`).join("; "));
check("geen verweesde regel in DYNAMISCHE_PLEKKEN", inv.verweesd.length === 0,
  inv.verweesd.map((p) => `${p.bestand} ${p.tabelExpr}`).join("; "));
// Een schrijfwijze die de lezer niet kent, valt hier op: een bestand met onConflict in de code (niet
// in commentaar) zonder een enkele vondst.
for (const [bestand, tekst] of bron) {
  // De lezer en de poort zelf noemen onConflict in hun teksten; write-policy alleen in een type.
  if (["lib/data-access/upsert-sleutels.ts", "lib/data-access/write-policy.ts", "scripts/check-upsert-sleutels.mjs"].includes(bestand)) continue;
  if (!/\bonConflict\b/.test(zonderCommentaar(tekst))) continue;
  check(`${bestand}: onConflict gevonden`, inv.vondsten.some((v) => v.bestand === bestand));
}
// De vijftien doelen zonder sleutel uit het onderzoek (B1): ze moeten in de inventaris staan, anders
// zegt een groene poort na migratie 116 niets.
const B1 = [
  ["ads_account_monthly_legacy", "client_id,month"], ["ads_account_weekly", "client_id,week_start"],
  ["ads_campaign_monthly_legacy", "client_id,campaign_id,month"], ["ads_campaign_impression_share", "client_id,campaign_id,month"],
  ["ads_adgroup_monthly", "client_id,ad_group_id,month"], ["ads_campaign_metadata", "client_id,campaign_id"],
  ["ads_keyword_performance_monthly", "client_id,keyword_id,month"],
  ["ads_search_terms_monthly", "client_id,search_term,campaign_name,ad_group_name,month"],
  ["ads_creative_performance", "client_id,ad_id,month"], ["ads_asset_group_performance_monthly", "client_id,asset_group_id,month"],
  ["ads_product_performance_monthly", "client_id,product_title,campaign_name,month"],
  ["google_ads_product_performance", "client_id,date,campaign_id,ad_group_id,product_item_id"],
  ["google_ads_checkout_funnel", "client_id,date,campaign_id,device"],
  ["merchant_product_snapshots", "client_id,account_id,offer_id"], ["analysis_prepared_context", "client_id,analysis_date"],
] as const;
for (const [t, k] of B1) check(`B1-doel in de inventaris: ${t}`, heeft(t, k));
// Constanten en objecten uit andere bestanden.
check("META_DAILY_CONFLICT op de Meta-schrijftabellen", heeft(FEITENTABELLEN.meta_account_daily, META_DAILY_CONFLICT) && heeft("meta_adset_daily", META_DAILY_CONFLICT));
for (const [t, k] of Object.entries(DAG_SLEUTELS)) check(`DAG_SLEUTELS: ${t}`, heeft(t, k));
for (const [t, p] of Object.entries(WRITABLE_TABLES)) {
  if (p.conflictTarget) check(`write-policy: ${t}`, heeft(t, p.conflictTarget));
}
check("write-policy: geen tabel zonder conflictTarget als doel",
  !inv.doelen.some((d) => d.plekken.some((p) => p.startsWith("app/api/data/")) && !WRITABLE_TABLES[d.tabel]?.conflictTarget));
check("de koppeltabellen van de drie kanalen", ["meta_connections", "linkedin_connections", "microsoft_connections"].every((t) => heeft(t, "client_id")));
check("de Microsoft-dagtabellen", ["microsoft_account_daily", "microsoft_campaign_daily", "microsoft_adgroup_daily"].every((t) => heeft(t, "client_id,date,entity_id")));

// Migratie 116 maakt voor elk B1-doel een sleutel op precies die kolommen, en NULLS NOT DISTINCT
// waar een sleutelkolom NULL mag zijn (de twee google_ads-tabellen).
{
  const sql = readFileSync("scripts/migrations/116_unieke_sleutels_en_indexen.sql", "utf8");
  const sleutels = [...sql.matchAll(/create unique index if not exists (\w+)\s+on public\.(\w+) \(([^)]+)\)(\s+nulls not distinct)?;/g)]
    .map((m) => ({ naam: m[1], tabel: m[2], kolommen: m[3].split(",").map((k) => k.trim()).join(","), nnd: !!m[4] }));
  check("116: vijftien unieke sleutels", sleutels.length === 15, String(sleutels.length));
  for (const [t, k] of B1) check(`116 dekt ${t}`, sleutels.some((s) => s.tabel === t && s.kolommen === k));
  check("116: NULLS NOT DISTINCT op precies de twee google_ads-tabellen",
    sleutels.filter((s) => s.nnd).map((s) => s.tabel).sort().join() === "google_ads_checkout_funnel,google_ads_product_performance");
  check("116: elke naam ook in de controle aan het eind", sleutels.every((s) => sql.split(`'${s.naam}'`).length === 2));
}

// ── 3. Het oordeel ─────────────────────────────────────────────────────────

const idx = (o: Partial<UniekeIndex> & { kolommen: string[] }): UniekeIndex =>
  ({ tabel: "t", naam: "i", heeftExpressie: false, predicaat: null, direct: true, nullsNotDistinct: false, ...o });
const tabel = (nullbaar: string[] = [], soort = "r"): Map<string, Tabelinfo> => new Map([["t", { soort, nullbaar: new Set(nullbaar) }]]);

check("volgorde maakt niet uit", passendeIndex("t", ["b", "a"], [idx({ kolommen: ["a", "b"] })]) !== null);
check("andere kolommen passen niet", passendeIndex("t", ["a"], [idx({ kolommen: ["a", "b"] })]) === null);
check("gedeeltelijke index past niet", passendeIndex("t", ["a"], [idx({ kolommen: ["a"], predicaat: "(x = 1)" })]) === null);
check("expressie-index past niet", passendeIndex("t", ["a"], [idx({ kolommen: [], heeftExpressie: true })]) === null);
check("uitgestelde constraint past niet", passendeIndex("t", ["a"], [idx({ kolommen: ["a"], direct: false })]) === null);
check("andere tabel past niet", passendeIndex("t", ["a"], [idx({ tabel: "u", kolommen: ["a"] })]) === null);

const o1 = beoordeelDoel({ tabel: "t", kolommen: "a,b" }, [idx({ kolommen: ["a", "b"] })], tabel());
check("passende sleutel: ok", o1.soort === "ok");
const o2 = beoordeelDoel({ tabel: "t", kolommen: "a,b" }, [], tabel());
check("geen sleutel: fout met 42P10", o2.soort === "fout" && o2.reden.includes("42P10"));
const o3 = beoordeelDoel({ tabel: "t", kolommen: "a,b" }, [idx({ kolommen: ["a", "b"] })], tabel(["b"]));
check("NULL-kolom zonder NULLS NOT DISTINCT: fout (de dubbelen van google_ads_product_performance)",
  o3.soort === "fout" && o3.reden.includes("NULLS NOT DISTINCT"));
const o4 = beoordeelDoel({ tabel: "t", kolommen: "a,b" }, [idx({ kolommen: ["a", "b"], nullsNotDistinct: true })], tabel(["b"]));
check("NULL-kolom met NULLS NOT DISTINCT: ok", o4.soort === "ok");
const o5 = beoordeelDoel({ tabel: "t", kolommen: "a" }, [idx({ kolommen: ["a"], predicaat: "(x)" })], tabel());
check("alleen een gedeeltelijke: fout die de bijna-passende noemt", o5.soort === "fout" && o5.reden.includes("met WHERE"));
const o6 = beoordeelDoel({ tabel: "t", kolommen: "a" }, [idx({ kolommen: ["a"] })], tabel([], "v"));
check("view: fout", o6.soort === "fout" && o6.reden.includes("geen tabel"));
const o7 = beoordeelDoel({ tabel: "weg", kolommen: "a" }, [], tabel());
check("ontbrekende tabel: fout", o7.soort === "fout");
const o8 = beoordeelDoel({ tabel: "meta_app_gebruikers", kolommen: "agency_id,meta_user_id" }, [], tabel());
check("ontbrekende klaargezette tabel: klaargezet", o8.soort === "klaargezet");
const o9 = beoordeelDoel({ tabel: "t", kolommen: "a" }, [], tabel(), { t: "migratie 999" });
check("klaargezet geldt niet meer zodra de tabel bestaat", o9.soort === "fout");

console.log(`upsert-sleutels: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
