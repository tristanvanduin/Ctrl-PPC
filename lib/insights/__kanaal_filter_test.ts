// Het kanaalfilter van de inzichten in de QUERY (kanaalFilterPostgrest), niet pas na een limiet.
// Bevinding ronde 11 december: het blok Inzichten haalde de 20 nieuwste sop_insights en filterde
// daarna op kanaal; waren die 20 van Meta, dan stond Google/LinkedIn/Microsoft leeg (de database
// had er tientallen) en verschenen onder LinkedIn de regel-inzichten uit de Google-data.
//
// Toetst: (1) het filter is precies channelOfSopType (met een kleine evaluator van de PostgREST-
// syntax die het gebruikt), (2) /api/data neemt het aan en weigert een vreemde kolom of kanaal,
// (3) het blok vraagt per kanaal in de query en toont onder een ander kanaal geen Google-regels.

import { readFileSync } from "node:fs";
import { channelOfSopType, kanaalFilterPostgrest, toonRegelInzichten, type InsightChannel } from "./channel-of";
import { validateRead } from "../data-access/read-policy";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { failed++; console.error("  ✗ " + msg); } else { console.log("  ✓ " + msg); }
}

// Splits op komma's buiten haakjes.
function splits(s: string): string[] {
  const uit: string[] = []; let diepte = 0; let huidig = "";
  for (const c of s) {
    if (c === "(") diepte++;
    if (c === ")") diepte--;
    if (c === "," && diepte === 0) { uit.push(huidig); huidig = ""; } else huidig += c;
  }
  uit.push(huidig);
  return uit;
}
function likeNaarRegex(p: string): RegExp {
  let r = "";
  for (let i = 0; i < p.length; i++) {
    const c = p[i];
    if (c === "\\") { r += p[++i].replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); continue; }
    if (c === "*" || c === "%") r += ".*";
    else if (c === "_") r += ".";
    else r += c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${r}$`);
}
// SQL-semantiek: een vergelijking met NULL is onbekend (telt als niet waar), alleen is.null raakt NULL.
function term(t: string, v: string | null): boolean {
  const m = /^and\((.*)\)$/.exec(t);
  if (m) return splits(m[1]).every((x) => term(x, v));
  const [, op, ...rest] = t.split(".");
  const arg = rest.join(".");
  if (op === "is" && arg === "null") return v === null;
  if (v === null) return false;
  if (op === "eq") return v === arg;
  if (op === "neq") return v !== arg;
  if (op === "like") return likeNaarRegex(arg).test(v);
  if (op === "not" && rest[0] === "like") return !likeNaarRegex(rest.slice(1).join(".")).test(v);
  throw new Error(`onbekende term ${t}`);
}
const voldoet = (or: string, v: string | null) => splits(or).some((t) => term(t, v));

const KANALEN: InsightChannel[] = ["google", "meta", "linkedin", "microsoft", "cross"];
const WAARDEN: Array<string | null> = [
  null, "monthly", "weekly", "biweekly", "analysis", "standalone", "search_terms",
  "meta_weekly", "meta_monthly", "meta_signals", "linkedin_biweekly", "linkedin_monthly",
  "microsoft_weekly", "microsoft_monthly", "cross_channel", "cross_channel_x", "metaXweekly", "linkedinX",
];

console.log("filter = channelOfSopType:");
for (const k of KANALEN) {
  const f = kanaalFilterPostgrest("sop_type", k);
  for (const v of WAARDEN) {
    assert(voldoet(f, v) === (channelOfSopType(v) === k), `${k}: ${String(v)} ${channelOfSopType(v) === k ? "wel" : "niet"}`);
  }
}
let gooit = false;
try { kanaalFilterPostgrest("sop_type),x.eq.(1", "meta"); } catch { gooit = true; }
assert(gooit, "kolom met leestekens wordt geweigerd (komt in de filtertekst)");

console.log("/api/data:");
const ok = validateRead({ table: "sop_insights", select: "id", clientId: "k", filters: [{ op: "kanaal", column: "sop_type", kanaal: "linkedin" }] }, true);
assert(ok.ok, "kanaalfilter op sop_type wordt aangenomen");
const fout1 = validateRead({ table: "sop_insights", select: "id", clientId: "k", filters: [{ op: "kanaal", column: "sop_type)", kanaal: "linkedin" }] }, true);
assert(!fout1.ok, "vreemde kolom geweigerd");
const fout2 = validateRead({ table: "sop_insights", select: "id", clientId: "k", filters: [{ op: "kanaal", column: "sop_type", kanaal: "tiktok" as InsightChannel }] }, true);
assert(!fout2.ok, "onbekend kanaal geweigerd");
const route = readFileSync("app/api/data/[table]/route.ts", "utf8");
assert(/f\.op === "kanaal"\) query = query\.or\(kanaalFilterPostgrest\(/.test(route), "de route past het kanaalfilter toe");

console.log("blok Inzichten:");
const blok = readFileSync("components/insights/insights-block.tsx", "utf8");
assert(/filters: channel \? \[\{ op: "kanaal", column: "sop_type", kanaal: channel \}\]/.test(blok), "de query filtert op kanaal");
assert(/\[clientId, refreshKey, channel\]/.test(blok), "een andere kanaalkeuze leest opnieuw");
assert(/\{toonRegels && \(/.test(blok) && !/\{!hasDbInsights && \(\s*<>/.test(blok), "regel-inzichten alleen via toonRegelInzichten");
assert(toonRegelInzichten(null, false) && toonRegelInzichten("google", false), "zonder filter of op Google: regel-inzichten als terugval");
for (const k of ["meta", "linkedin", "microsoft", "cross"] as InsightChannel[]) {
  assert(!toonRegelInzichten(k, false), `${k}: geen Google-regelinzichten als terugval`);
}
assert(!toonRegelInzichten("google", true), "met AI-inzichten geen regel-inzichten");

if (failed > 0) { console.error(`\n${failed} assertie(s) gefaald`); process.exit(1); }
console.log("\nalle kanaalfilter-tests geslaagd");
