// De lichte weekly/biweekly-synthese staat standaard uit omdat niets zijn uitvoer leest
// (docs/ai-kosten-besparing-2026-12.md, voorstel 2). Die afweging klopt alleen zolang dat zo blijft.
// Komt er een lezer bij -- een pagina, PDF, vervolgstap of prompt die cross_channel_synthesis_weekly_v1
// of _biweekly_v1 opvraagt -- dan zou die lezer stil op oude of geen data draaien, want de trigger
// schrijft niets meer. Deze test faalt dan, zodat iemand bewust kiest: de trigger aanzetten
// (LITE_SYNTHESE=aan, of de standaard omdraaien) of de lezer weghalen.
//
// Statisch, want een lezer hoeft niet te draaien om de beslissing te veranderen. Twee soorten:
//   1. Direct: de sectienamen, de llm_usage-sop_types, een opgebouwde sectienaam, of een import van
//      de lite-module, ergens in app/, components/, lib/ of scripts/ buiten de schrijvende modules.
//   2. Indirect: een query op sop_analysis_output zonder sectiefilter die de lite-rijen kan meepakken.
//      De lite-rijen staan onder sop_type "cross_channel", dus een query op dat sop_type zonder
//      sectie, of op geen van beide, telt als mogelijke lezer. Ook ruwe SQL (scripts/supabase-sql.mjs):
//      "from sop_analysis_output" zonder voorwaarde op section.
// scripts/ hoort erbij: een evaluatie- of rapportscript dat de lite-secties leest, draait net zo stil
// op oude data als een pagina, en score-evaluatieset.mjs las ze al mee.
// Onderaan een zelftest: de detector moet bekende gevallen aanwijzen, anders zegt "geen lezer" niets.
// Draaien: tsx --tsconfig ./tsconfig.json lib/analysis/__lite_synthese_lezers_test.ts

import fs from "node:fs";
import path from "node:path";
import { liteSyntheseAan } from "./auto-cross-channel-trigger";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const ROOT = path.resolve(__dirname, "..", "..");
const MAPPEN = ["app", "components", "lib", "scripts"];

// Deze twee schrijven de lite-synthese; de lite-module leest zijn eigen slot alleen om dubbel
// schrijven te voorkomen (liteAlreadySynthesized), dat is geen afnemer.
const SCHRIJVERS = new Set([
  "lib/analysis/cross-channel-synthesis-lite.ts",
  "lib/analysis/auto-cross-channel-trigger.ts",
]);

// Query's op sop_analysis_output zonder sectie- en zonder sop_type-filter die bekeken zijn. Een
// uitzondering zonder reden is later niet van een vergissing te onderscheiden; een uitzondering die
// niet meer nodig is, faalt hieronder ook, zodat de lijst alleen kan krimpen.
const ONGEFILTERD_TOEGESTAAN = new Map<string, string>([
  ["app/api/client-reports/route.ts",
    "pakt de nieuwste rij van elk type als promptcontext voor het klantrapport. Kon een lite-rij zijn; " +
    "met de trigger uit niet meer voor nieuwe dagen, dus dit wordt er alleen beter van. Beter is een " +
    "filter op section 'full', maar dat is een eigen wijziging."],
  ["app/api/public/platform-pulse/route.ts",
    "leest alleen client_id om klanten met een analyse te tellen; de inhoud van de rij doet er niet toe."],
  ["lib/analysis/decision-brief.ts",
    "leest op id; die id's komen uit een eerdere query op de maandtypes en structured_monthly_v2."],
]);

type Vondst = { soort: "direct" | "ongefilterd"; regel: number; tekst: string };

const DIRECTE_PATRONEN: RegExp[] = [
  /cross_channel_synthesis_(bi)?weekly/,
  /["'`]cross_channel_(bi)?weekly["'`]/,
  /cross_channel_synthesis_\$\{/,
  /cross_channel_\$\{/,
  // Alleen een echte import: een verwijzing in commentaar ("hergebruikt door ...-lite.ts") leest niets.
  /(from\s+|import\(\s*)["'][^"']*cross-channel-synthesis-lite["']/,
];

function regelVan(src: string, index: number): number {
  return src.slice(0, index).split("\n").length;
}

/** Een query loopt vanaf from("sop_analysis_output") tot de volgende puntkomma of de volgende
 *  from(: in een Promise.all staan query's met een komma achter elkaar, en dan mag het filter van
 *  de volgende query niet meetellen voor deze. */
function queryStukken(src: string): Array<{ index: number; tekst: string }> {
  const stukken: Array<{ index: number; tekst: string }> = [];
  const beginnen = [/from\(\s*["']sop_analysis_output["']\s*\)/g, /dbSelect(<[^>]*>)?\(\s*["']sop_analysis_output["']/g];
  for (const re of beginnen) {
    for (const m of src.matchAll(re)) {
      const start = m.index ?? 0;
      const rest = src.slice(start + m[0].length, start + m[0].length + 1500);
      const eindes = [rest.indexOf(";"), rest.search(/\.from\(/), rest.search(/dbSelect/)].filter((i) => i >= 0);
      const eind = eindes.length > 0 ? Math.min(...eindes) : rest.length;
      stukken.push({ index: start, tekst: m[0] + rest.slice(0, eind) });
    }
  }
  return stukken;
}

/** Ruwe SQL: vanaf "from sop_analysis_output" tot het eind van de template-string of de volgende
 *  from. Een delete heeft geen select en telt dus niet als lezen. */
function sqlStukken(src: string): Array<{ index: number; tekst: string }> {
  const stukken: Array<{ index: number; tekst: string }> = [];
  for (const m of src.matchAll(/\bfrom\s+(?:public\.)?sop_analysis_output\b/gi)) {
    const start = m.index ?? 0;
    // Alleen binnen een template-string met een select ervoor: commentaar als "id from
    // sop_analysis_output (for FK linking)" is geen query.
    const open = src.lastIndexOf("`", start);
    if (open < 0 || (src.slice(0, start).match(/`/g) ?? []).length % 2 === 0) continue;
    if (!/\bselect\b/i.test(src.slice(open, start))) continue;
    const rest = src.slice(start + m[0].length, start + m[0].length + 1500);
    const eindes = [rest.indexOf("`"), rest.search(/\bfrom\s/i)].filter((i) => i >= 0);
    const eind = eindes.length > 0 ? Math.min(...eindes) : rest.length;
    stukken.push({ index: start, tekst: m[0] + rest.slice(0, eind) });
  }
  return stukken;
}

function sqlFiltertLiteWeg(q: string): boolean {
  if (/\b(?:where|and)\s+(?:\w+\.)?section\s*(?:=|in\b|like\b|not\b|<>)/i.test(q)) return true;
  const t = q.match(/\bsop_type\s*=\s*'([a-z_]+)'/i);
  return t !== null && t[1] !== "cross_channel";
}

function isLezing(q: string): boolean {
  if (/\.(insert|upsert|delete|update)\(/.test(q)) return false;
  return /\.select\(|select:/.test(q);
}

function filtertOpSectie(q: string): boolean {
  return /\.(eq|in)\(\s*["']section["']/.test(q) || /column:\s*["']section["']/.test(q);
}

/** Het sop_type-filter, of null als er geen is. */
function sopTypeFilter(q: string): string | null {
  const m = q.match(/\.(?:eq|in)\(\s*["']sop_type["']\s*,\s*([^)]*)\)/) ?? q.match(/column:\s*["']sop_type["'][^}]*?value[s]?:\s*([^}]*)/);
  return m ? m[1].trim() : null;
}

function zoekLezers(src: string): Vondst[] {
  const vondsten: Vondst[] = [];
  for (const re of DIRECTE_PATRONEN) {
    const g = new RegExp(re.source, "g");
    for (const m of src.matchAll(g)) vondsten.push({ soort: "direct", regel: regelVan(src, m.index ?? 0), tekst: m[0] });
  }
  for (const { index, tekst } of queryStukken(src)) {
    if (!isLezing(tekst) || filtertOpSectie(tekst)) continue;
    const sopType = sopTypeFilter(tekst);
    // Een filter op een ander sop_type sluit de lite-rijen uit. "cross_channel" (letterlijk of
    // via een constante) niet: daar staan ze juist onder.
    const kanLite = sopType === null || /cross_channel|CROSS_CHANNEL|\bSOP_TYPE\b/.test(sopType);
    if (kanLite) vondsten.push({ soort: "ongefilterd", regel: regelVan(src, index), tekst: tekst.replace(/\s+/g, " ").slice(0, 120) });
  }
  for (const { index, tekst } of sqlStukken(src)) {
    if (!sqlFiltertLiteWeg(tekst)) vondsten.push({ soort: "ongefilterd", regel: regelVan(src, index), tekst: tekst.replace(/\s+/g, " ").slice(0, 120) });
  }
  return vondsten;
}

function bestanden(map: string): string[] {
  const uit: string[] = [];
  const loop = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") loop(p); }
      else if (/\.(ts|tsx|mjs|js)$/.test(e.name) && !e.name.startsWith("__")) uit.push(p);
    }
  };
  loop(path.join(ROOT, map));
  return uit;
}

function main() {
  console.log("Zelftest: de detector wijst bekende lezers aan en laat gefilterde query's met rust");
  {
    const gevallen: Array<[string, string, Vondst["soort"] | null]> = [
      ["sectienaam letterlijk", `.eq("section", "cross_channel_synthesis_weekly_v1")`, "direct"],
      ["biweekly-sectie in een catalogus", `{ section: "cross_channel_synthesis_biweekly_v1" }`, "direct"],
      ["opgebouwde sectienaam", "const s = `cross_channel_synthesis_${cadans}_v1`;", "direct"],
      ["llm_usage-sop_type", `.eq("sop_type", "cross_channel_weekly")`, "direct"],
      ["import van de lite-module", `import { x } from "@/lib/analysis/cross-channel-synthesis-lite";`, "direct"],
      ["dynamische import van de lite-module", `const m = await import("./cross-channel-synthesis-lite");`, "direct"],
      ["bestandsnaam in commentaar", `// hergebruikt door cross-channel-synthesis-lite.ts`, null],
      ["cross_channel zonder sectie",
        `supabase.from("sop_analysis_output").select("output").eq("client_id", id).eq("sop_type", "cross_channel").limit(1);`, "ongefilterd"],
      ["cross_channel via constante zonder sectie",
        `supabase.from("sop_analysis_output").select("output").eq("sop_type", SOP_TYPE).limit(1);`, "ongefilterd"],
      ["geen enkel filter",
        `supabase.from("sop_analysis_output").select("output, sop_type").eq("client_id", id).order("analysis_date").limit(1);`, "ongefilterd"],
      ["dbSelect zonder sectie",
        `dbSelect<{ output: string }>("sop_analysis_output", { select: "output", clientId, filters: [{ op: "eq", column: "sop_type", value: "cross_channel" }] });`, "ongefilterd"],
      ["maandsynthese met sectie",
        `supabase.from("sop_analysis_output").select("output").eq("sop_type", "cross_channel").eq("section", "cross_channel_synthesis_v1").limit(1);`, null],
      ["ander sop_type zonder sectie",
        `supabase.from("sop_analysis_output").select("analysis_date").eq("sop_type", "monthly").limit(1);`, null],
      ["schrijven is geen lezen",
        `supabase.from("sop_analysis_output").insert({ sop_type: "cross_channel" });`, null],
      ["filter van de volgende query telt niet mee",
        `Promise.all([supabase.from("sop_analysis_output").select("output").eq("client_id", id).limit(1), supabase.from("x").select("a").eq("section", "s")]);`, "ongefilterd"],
      ["ruwe SQL zonder sectie",
        "await sql(`select o.output from sop_analysis_output o where o.client_id = '${KLANT}'`);", "ongefilterd"],
      ["ruwe SQL met sectie",
        "await sql(`select output from sop_analysis_output where sop_type = 'cross_channel' and section = 'cross_channel_synthesis_v1'`);", null],
      ["ruwe SQL op ander sop_type",
        "await sql(`select output from sop_analysis_output where sop_type = 'monthly'`);", null],
      ["ruwe SQL delete is geen lezen",
        "await sql(`delete from sop_analysis_output where client_id = 'x'`);", null],
      ["'from sop_analysis_output' in commentaar",
        "/** id from sop_analysis_output (for FK linking) */ analysisId: string;", null],
      ["'uit sop_analysis_output' in commentaar",
        "// de PDF-render leest op dit moment uit sop_analysis_output", null],
    ];
    for (const [naam, bron, verwacht] of gevallen) {
      const v = zoekLezers(bron);
      if (verwacht === null) check(`zelftest: ${naam} -> geen vondst`, v.length === 0, JSON.stringify(v));
      else check(`zelftest: ${naam} -> ${verwacht}`, v.some((x) => x.soort === verwacht), JSON.stringify(v));
    }
  }

  console.log("\nDe trigger staat standaard uit");
  const orig = process.env.LITE_SYNTHESE;
  delete process.env.LITE_SYNTHESE;
  const standaardUit = !liteSyntheseAan();
  if (orig === undefined) delete process.env.LITE_SYNTHESE; else process.env.LITE_SYNTHESE = orig;
  check("zonder LITE_SYNTHESE is de lite-synthese uit", standaardUit);

  console.log("\nGeen lezer van de lite-synthese in app/, components/, lib/ en scripts/");
  const directe: string[] = [];
  const ongefilterd = new Map<string, string[]>();
  for (const map of MAPPEN) {
    for (const bestand of bestanden(map)) {
      const rel = path.relative(ROOT, bestand).split(path.sep).join("/");
      if (SCHRIJVERS.has(rel)) continue;
      const src = fs.readFileSync(bestand, "utf8");
      for (const v of zoekLezers(src)) {
        if (v.soort === "direct") directe.push(`${rel}:${v.regel}  ${v.tekst}`);
        else ongefilterd.set(rel, [...(ongefilterd.get(rel) ?? []), `${rel}:${v.regel}  ${v.tekst}`]);
      }
    }
  }
  const nieuwOngefilterd = [...ongefilterd.entries()].filter(([rel]) => !ONGEFILTERD_TOEGESTAAN.has(rel)).flatMap(([, r]) => r);
  const lezers = [...directe, ...nieuwOngefilterd];
  check(
    standaardUit
      ? "geen lezer terwijl de trigger standaard uit staat (zet LITE_SYNTHESE standaard aan of haal de lezer weg)"
      : "trigger staat standaard aan: lezers zijn toegestaan",
    !standaardUit || lezers.length === 0,
    "\n    " + lezers.join("\n    "),
  );

  // Een uitzondering die niets meer uitzondert hoort weg: anders blijft hij staan als vrijbrief
  // voor een toekomstige ongefilterde query in hetzelfde bestand.
  for (const [rel, reden] of ONGEFILTERD_TOEGESTAAN) {
    check(`uitzondering ${rel} is nog nodig`, ongefilterd.has(rel), `(${reden.slice(0, 60)}...) -- haal hem van de lijst`);
    check(`uitzondering ${rel} heeft een reden`, reden.trim().length > 20);
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  if (failed > 0) process.exit(1);
}

main();
