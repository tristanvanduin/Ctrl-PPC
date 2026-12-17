// Broncheck en gedrag: geen API-route zet nog een ruwe foutmelding in een antwoord.
// Draaien: tsx lib/google-db/__geen_ruwe_fout_test.ts
//
// Waarom (17 december 2026). De maandanalyse gaf bij een weigering van OpenRouter letterlijk terug:
// "OpenRouter 403: {"error":{"message":"Budget limit exceeded (monthly limit)", ... guardrail_id ... manage_url ...}}".
// Elders stonden modelnamen in foutteksten. De regel van lib/google-db/rustige-fout.ts (een gebruiker ziet één
// vaste zin, een platformbeheerder een korte regel zonder geheimen, de melding gaat naar de log) geldt nu voor
// ELKE route in app/api en voor de helpers die er een antwoord voor bouwen.
//
// Deel 1 scant de bron: een antwoord (Response.json, NextResponse.json, new Response) of een foutveld (error,
// errorMessage, detail, fout, melding, bericht, storage_error) met een ruwe melding erin: `x.message`,
// `String(err)`, `err.toString()`, een identifier die daaruit is toegewezen, of in een 5xx-antwoord een kale
// foutvariabele (`{ error: error }`: een Supabase-fout wordt zo als JSON doorgegeven). Logregels, `throw` en
// de rustige hulpjes tellen niet. Uitzonderingen alleen in UITZONDERINGEN, met reden.
// Deel 2 toetst de herkenning (AI-budget, 429, time-out, Google-quotum) en dat er geen modelnaam, URL of id in
// de regel voor de gebruiker of de beheerder komt.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zonderCommentaar } from "../data-access/upsert-sleutels";
import {
  ALGEMENE_MELDING, FOUT_ZINNEN, herkenFout, korteTechnischeRegel, rustigeZin, rustigFoutLichaam, zonderGeheimen,
} from "./rustige-fout";
import { aiBudgetDedupeSleutel, aiBudgetMelding } from "./ai-budget-melding";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const WORTEL = join(__dirname, "..", "..");

/**
 * Bewuste uitzonderingen: bestand -> [stuk tekst dat in de vondst staat, reden]. Een vondst telt als toegestaan
 * als zijn tekst het stuk bevat. Deze lijst hoort niet te groeien zonder reden.
 */
export const UITZONDERINGEN: Record<string, readonly (readonly [string, string])[]> = {
  "app/api/kanaal-koppeling/route.ts": [["e instanceof AccountBezetFout", "eigen tekst van de route (409, AccountBezetFout formuleert hem zelf)"]],
  "app/api/eval/replay/route.ts": [
    ["e instanceof LLMConfigFout", "eigen validatietekst (400) over een fout in het verzoek; alleen het platform speelt fixtures af"],
    ["scorecard: { error: message }", "eval_runs, alleen platform; geen antwoord (het antwoord gaat via rustigFoutAntwoord)"],
  ],
  "app/api/sync/merchant/route.ts": [["result.message", "eigen tekst van syncMerchantProductSnapshots (\"Merchant snapshot vernieuwd\", ...)"]],
  "app/api/analysis/biweekly/route.ts": [["freshness.message", "eigen tekst van checkDataFreshness (de dataleeftijd), geen externe bron"]],
  "app/api/analysis/monthly/route.ts": [
    ["freshness.message", "eigen tekst van checkDataFreshness (de dataleeftijd), geen externe bron"],
    ["inventaris: null, fout: e instanceof Error", "interne uitkomst van de uitsluitingeninventaris; alleen gelogd (logger.warn), nooit in een antwoord"],
    ["error: { message: e instanceof Error", "interne vorm { data, error } voor de lezer erna (die logt), geen antwoord"],
  ],
  "app/api/analysis/weekly/route.ts": [["freshness.message", "eigen tekst van checkDataFreshness (de dataleeftijd), geen externe bron"]],
  "app/api/analysis/geo-clone/route.ts": [["fout: e instanceof DataLaagFout", "interne uitkomst; de route logt hem en antwoordt met rustigeZin"]],
  "app/api/analysis/meta-briefing/route.ts": [["issues: lastIssues", "zod-validatie van de eigen modeluitvoer (pad en regel), geen externe bron; 422"]],
  "lib/indeling/ai-voorstel-server.ts": [
    ["fout: `client_settings: ${inst.error.message}`", "interne uitkomst van laadAiInvoer; de route logt hem en antwoordt met rustigeUitkomst"],
    ["return { fout: (e as Error)?.message", "interne uitkomst van laadAiInvoer; de route logt hem en antwoordt met rustigeUitkomst"],
  ],
};

const RAUW = /\.message\b|\bString\(\s*(?:e|err|error|fout|ex)\s*\)|\.toString\(\)/;
const FOUTVELD = /\b(error|errorMessage|detail|fout|melding|bericht|storage_error)\s*:\s*([^,}\n]*)/g;
/** Zo ver na een toewijzing telt de variabele als besmet. */
const BEREIK_REGELS = 25;
const KALE_FOUT = /\berror\s*:\s*(e|err|error|\w+Error|\w+Fout|fout)\s*[,}]/;

/** Het stuk tussen de haakjes vanaf `open` (de positie van "("), met strings en sjablonen meegeteld. */
function tussenHaakjes(tekst: string, open: number): string {
  let diepte = 0;
  for (let i = open; i < tekst.length; i++) {
    const c = tekst[i];
    if (c === "\"" || c === "'" || c === "`") {
      const q = c;
      i++;
      while (i < tekst.length && tekst[i] !== q) { if (tekst[i] === "\\") i++; i++; }
      continue;
    }
    if (c === "(") diepte++;
    else if (c === ")") { diepte--; if (diepte === 0) return tekst.slice(open + 1, i); }
  }
  return tekst.slice(open + 1);
}

/** Haalt logregels, throw-zinnen en de rustige hulpjes weg: daar mag de ruwe melding staan. */
function zonderToegestaneAanroepen(tekst: string): string {
  let uit = tekst;
  const re = /\b(?:logger\.\w+|console\.\w+|throw new \w+|korteTechnischeRegel|rustigeZin|rustigFoutAntwoord|rustigFoutLichaam|zonderGeheimen)\s*\(/g;
  for (;;) {
    re.lastIndex = 0;
    const m = re.exec(uit);
    if (!m) return uit;
    const open = m.index + m[0].length - 1;
    const binnen = tussenHaakjes(uit, open);
    uit = uit.slice(0, m.index) + " ".repeat(m[0].length + binnen.length + 1) + uit.slice(open + binnen.length + 2);
  }
}

export interface RuweVondst { regel: number; tekst: string; waarom: string }

/** Alle plekken in een bron waar een ruwe melding in een antwoord of foutveld komt. Puur. */
export function ruweFoutVondsten(bron: string): RuweVondst[] {
  const tekst = zonderToegestaneAanroepen(zonderCommentaar(bron));
  const regelVan = (pos: number) => tekst.slice(0, pos).split("\n").length;
  const regelTekst = (pos: number) => tekst.split("\n")[regelVan(pos) - 1].trim();
  const uit: RuweVondst[] = [];

  // Identifiers die uit een ruwe melding zijn toegewezen: alleen binnen BEREIK_REGELS regels na de toewijzing
  // (geen scope-analyse; zo telt een andere `melding` verderop in hetzelfde bestand niet mee).
  const besmet: { naam: string; van: number; tot: number; toewijzing: string }[] = [];
  const bijToewijzing = (naam: string, waarde: string, pos: number) => {
    if (!RAUW.test(waarde)) return;
    const r = regelVan(pos);
    besmet.push({ naam, van: r, tot: r + BEREIK_REGELS, toewijzing: regelTekst(pos) });
  };
  for (const m of tekst.matchAll(/\b(?:const|let|var)\s+(\w+)(?:\s*:\s*[^=]+)?\s*=\s*([^;\n]*)/g)) bijToewijzing(m[1], m[2], m.index!);
  for (const m of tekst.matchAll(/(?:^|[;{\s])(\w+)\s*=\s*(?!=)([^;\n]*)/g)) bijToewijzing(m[1], m[2], m.index!);
  const besmetIn = (stuk: string, pos: number) => {
    const r = regelVan(pos);
    return besmet.find((b) => r > b.van && r <= b.tot && new RegExp(`(?<![.\\w])${b.naam}\\b`).test(stuk)) ?? null;
  };

  // 1. Antwoorden.
  for (const m of tekst.matchAll(/\b(?:(?:Next)?Response\.json|new\s+(?:Next)?Response)\s*\(/g)) {
    const open = m.index! + m[0].length - 1;
    const args = tussenHaakjes(tekst, open);
    const status = Number(args.match(/status:\s*(\d{3})/)?.[1] ?? 200);
    const b = besmetIn(args, m.index!);
    const waarom = RAUW.test(args) ? "ruwe melding in het antwoord"
      : b ? `variabele uit een ruwe melding (${b.naam}) in het antwoord`
      : status >= 500 && KALE_FOUT.test(args) ? "kale foutvariabele in een 5xx-antwoord"
      : null;
    if (waarom) uit.push({ regel: regelVan(m.index!), tekst: `${regelTekst(m.index!)} ${args.replace(/\s+/g, " ").slice(0, 160)}${b ? ` <= ${b.toewijzing}` : ""}`, waarom });
  }
  // 2. Foutvelden elders (resultaatlijsten, markProgressFailed, metadata).
  for (const m of tekst.matchAll(FOUTVELD)) {
    const waarde = m[2];
    const b = besmetIn(waarde, m.index!);
    if (RAUW.test(waarde) || b) {
      const r = regelVan(m.index!);
      if (!uit.some((v) => v.regel === r)) uit.push({ regel: r, tekst: `${regelTekst(m.index!)}${b ? ` <= ${b.toewijzing}` : ""}`, waarom: `ruwe melding in het veld ${m[1]}` });
    }
  }
  return uit;
}

function bestanden(dir: string, uit: string[] = []): string[] {
  for (const naam of readdirSync(dir)) {
    const pad = join(dir, naam);
    if (statSync(pad).isDirectory()) bestanden(pad, uit);
    else if (/\.ts$/.test(naam) && !/^__.*_test\.ts$/.test(naam)) uit.push(pad);
  }
  return uit;
}

/** De helpers buiten app/api die een antwoord (of het lichaam ervan) bouwen. */
const HELPERS = [
  "lib/analysis/db-veilig.ts",
  "lib/data-access/lees-fout.ts",
  "lib/indeling/ai-voorstel-server.ts",
  "lib/tenancy/google-accountlijst.ts",
  "lib/google-db/rustige-fout-server.ts",
  "lib/decision/decision-skeleton.ts",
];

console.log("1. De bron: geen ruwe melding in een antwoord");
{
  const routes = bestanden(join(WORTEL, "app", "api"));
  check("app/api heeft routes", routes.length > 50, String(routes.length));
  const paden = [...routes, ...HELPERS.map((h) => join(WORTEL, h))];
  const gebruikt = new Set<string>();
  let vondsten = 0;
  for (const pad of paden) {
    const rel = relative(WORTEL, pad).split("\\").join("/");
    for (const v of ruweFoutVondsten(readFileSync(pad, "utf8"))) {
      const uitz = (UITZONDERINGEN[rel] ?? []).find(([stuk]) => v.tekst.includes(stuk));
      if (uitz) { gebruikt.add(`${rel}::${uitz[0]}`); continue; }
      vondsten++;
      check(`${rel}:${v.regel} ${v.waarom}`, false, v.tekst);
    }
  }
  check("geen ruwe meldingen buiten de uitzonderingen", vondsten === 0, String(vondsten));
  for (const [rel, lijst] of Object.entries(UITZONDERINGEN)) {
    for (const [stuk, reden] of lijst) {
      check(`uitzondering met reden: ${rel} ${stuk}`, reden.trim().length > 10);
      check(`uitzondering nog nodig (anders weghalen): ${rel} ${stuk}`, gebruikt.has(`${rel}::${stuk}`));
    }
  }
}

console.log("2. De detector zelf (zelftest: hij moet de bekende vormen vinden)");
{
  const vind = (bron: string) => ruweFoutVondsten(bron).length;
  check("err.message in een antwoord", vind(`return Response.json({ error: err instanceof Error ? err.message : "x" }, { status: 500 });`) === 1);
  check("NextResponse en een sjabloon", vind("return NextResponse.json({ error: `Faalde: ${e.message}` }, { status: 500 });") === 1);
  check("String(err) in een detailveld", vind(`resultaten.push({ id, error: String(err) });`) === 1);
  check("via een variabele", vind(`const melding = e instanceof Error ? e.message : String(e);\nreturn Response.json({ error: melding }, { status: 500 });`) === 1);
  check("kale Supabase-fout in een 500", vind(`if (error) return Response.json({ error }, { status: 500 });\nif (error) return Response.json({ error: error }, { status: 500 });`) >= 1);
  check("markProgressFailed met de ruwe tekst", vind(`await markProgressFailed(sb, { jobId, errorMessage: err.message });`) === 1);
  check("e.toString()", vind(`return new Response(JSON.stringify({ error: e.toString() }), { status: 500 });`) === 1);
  check("een logregel telt niet", vind(`logger.error("x", { error: err.message });\nconsole.error(\`\${e.message}\`);`) === 0);
  check("een throw telt niet", vind("throw new Error(`Opslaan mislukt: ${err.message}`);") === 0);
  check("de rustige hulpjes tellen niet", vind(`return rustigFoutAntwoord("x", err);\nconst f = { error: korteTechnischeRegel(err) };`) === 0);
  check("een eigen validatietekst telt niet", vind(`return Response.json({ error: "client_id is verplicht" }, { status: 400 });`) === 0);
  check("commentaar telt niet", vind(`// return Response.json({ error: err.message })`) === 0);
}

console.log("3. De herkenning");
{
  const budget = new Error('OpenRouter 403: {"error":{"message":"Budget limit exceeded (monthly limit)","metadata":{"guardrail_id":"gr_7f3a9c2e1b","manage_url":"https://openrouter.ai/settings/guardrails/gr_7f3a9c2e1b"}}}');
  check("OpenRouter 403 op het budget: ai_budget", herkenFout(budget)?.code === "ai_budget", JSON.stringify(herkenFout(budget)));
  check("met de vaste zin", herkenFout(budget)?.zin === FOUT_ZINNEN.ai_budget && /maandbudget van het platform/.test(FOUT_ZINNEN.ai_budget));
  check("OpenRouter 402 (tegoed op): ai_budget", herkenFout(new Error("OpenRouter 402: Insufficient credits"))?.code === "ai_budget");
  check("OpenRouter 403 op een guardrail: ai_budget", herkenFout(new Error("OpenRouter 403: guardrail blocked this key"))?.code === "ai_budget");
  check("een gewone OpenRouter 403 zonder budget is geen budget", herkenFout(new Error("OpenRouter 403: Forbidden region"))?.code !== "ai_budget");
  check("een 403 van iets anders is geen budget", herkenFout(new Error("Supabase 403: budget table denied"))?.code !== "ai_budget");
  check("429: rate_limit", herkenFout(new Error("OpenRouter 429: Rate limit exceeded"))?.code === "rate_limit");
  check("too many requests: rate_limit", herkenFout(new Error("Too Many Requests"))?.code === "rate_limit");
  check("status 429 op het object: rate_limit", herkenFout({ status: 429, message: "slow down" })?.code === "rate_limit");
  check("Google RESOURCE_EXHAUSTED: google_quotum, niet rate_limit", herkenFout(new Error("Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED"))?.code === "google_quotum");
  const abort = new Error("The operation was aborted"); abort.name = "AbortError";
  check("AbortError: time_out", herkenFout(abort)?.code === "time_out");
  check("timed out: time_out", herkenFout(new Error("request timed out after 300000ms"))?.code === "time_out");
  check("Postgres statement timeout (Supabase-object): time_out", herkenFout({ code: "57014", message: "canceling statement due to statement timeout" })?.code === "time_out");
  check("de oorzaak telt mee", herkenFout(new Error("stap 3 mislukt", { cause: new Error("OpenRouter 429: slow") }))?.code === "rate_limit");
  check("onbekend: null", herkenFout(new Error("kolom bestaat niet")) === null);
  check("rustigeZin: onbekend geeft de standaardzin", rustigeZin(new Error("x")) === ALGEMENE_MELDING && rustigeZin(new Error("x"), "eigen") === "eigen");
  check("rustigeZin: budget geeft de budgetzin", rustigeZin(budget) === FOUT_ZINNEN.ai_budget);
}

console.log("4. Geen modelnaam, URL of id in de regels");
{
  const budget = new Error('OpenRouter 403: {"error":{"message":"Budget limit exceeded (monthly limit)","metadata":{"guardrail_id":"gr_7f3a9c2e1b","manage_url":"https://openrouter.ai/settings/guardrails/gr_7f3a9c2e1b"}}}');
  const leeg = new Error("OpenRouter (stap-3): leeg antwoord na 3 pogingen (model aanbieder/model-x-1.5, 1200 tokens verbruikt).");
  const metUrl = new Error("fetch to https://api.example.com/v1/x?key=sk-abcdef0123456789 failed, guardrail_id=gr_123abc, request id 3f2b1c4d-1111-2222-3333-444455556666");
  for (const [naam, err] of [["budget", budget], ["leeg antwoord", leeg], ["url en id", metUrl]] as const) {
    const gebruiker = JSON.stringify(rustigFoutLichaam(err, false, ALGEMENE_MELDING));
    const beheer = rustigFoutLichaam(err, true, ALGEMENE_MELDING);
    const alles = `${gebruiker} ${beheer.technisch}`;
    check(`${naam}: geen modelnaam`, !/aanbieder\/model-x|model-x-1\.5/.test(alles), alles);
    check(`${naam}: geen URL`, !/https?:\/\/|openrouter\.ai\//.test(alles), alles);
    check(`${naam}: geen guardrail-id of sleutel`, !/gr_7f3a9c2e1b|gr_123abc|sk-abcdef|guardrail_id|manage_url/.test(alles), alles);
    check(`${naam}: geen uuid`, !/3f2b1c4d-1111/.test(alles), alles);
    const zin = String(JSON.parse(gebruiker).error);
    check(`${naam}: de gebruiker ziet geen techniek`, !/OpenRouter|403|\{|tokens|pogingen|fetch/.test(zin) && !("technisch" in JSON.parse(gebruiker)), gebruiker);
    check(`${naam}: de beheerder krijgt één korte regel`, typeof beheer.technisch === "string" && beheer.technisch.length > 0 && beheer.technisch.length <= 160 && !beheer.technisch.includes("\n"), String(beheer.technisch));
  }
  const b = rustigFoutLichaam(budget, true, ALGEMENE_MELDING);
  check("budget: code ai_budget in het antwoord", b.code === "ai_budget" && b.error === FOUT_ZINNEN.ai_budget, JSON.stringify(b));
  check("budget: de beheerder ziet waarom", /ai_budget/.test(String(b.technisch)) && /OpenRouter 403/.test(String(b.technisch)), String(b.technisch));
  check("zonderGeheimen: een Bearer-token weg", !/abc\.def/.test(zonderGeheimen("401 Bearer abc.def.ghi")));
  check("zonderGeheimen: een e-mailadres weg", !/@/.test(zonderGeheimen("user jan@bureau.nl not found")));
  check("korteTechnischeRegel: een Supabase-object geeft zijn melding, niet de JSON", korteTechnischeRegel({ code: "42P01", message: "relation x does not exist", details: null }) === "42P01: relation x does not exist", korteTechnischeRegel({ code: "42P01", message: "relation x does not exist" }));
  check("de vaste zinnen noemen geen aanbieder, status of quotumgetal", Object.values(FOUT_ZINNEN).every((z) => !/OpenRouter|Google Ads API|\d{3}|quota|RESOURCE/.test(z)));
}

console.log("5. De melding voor de platformbeheerder");
{
  check("één sleutel per UTC-dag", aiBudgetDedupeSleutel(new Date("2026-12-17T23:59:00Z")) === aiBudgetDedupeSleutel(new Date("2026-12-17T00:01:00Z")) && aiBudgetDedupeSleutel(new Date("2026-12-17T00:01:00Z")) !== aiBudgetDedupeSleutel(new Date("2026-12-18T00:01:00Z")));
  const m = aiBudgetMelding("2026-12-17T10:00:00Z");
  check("een rode melding naar Beheer", m !== null && m.severity === "critical" && m.href === "/admin" && /maandbudget/.test(m.message), JSON.stringify(m));
  check("zonder stand geen melding", aiBudgetMelding(null) === null && aiBudgetMelding("onzin") === null);
  // De bel en Beheer lezen hem uit /api/admin/datastand.
  const route = readFileSync(join(WORTEL, "app/api/admin/datastand/route.ts"), "utf8");
  const bel = readFileSync(join(WORTEL, "components/layout/top-bar.tsx"), "utf8");
  const beheer = readFileSync(join(WORTEL, "components/beheer/datastand-per-klant.tsx"), "utf8");
  check("datastand geeft aiBudget mee", /leesAiBudgetStand\(admin\)/.test(route) && /aiBudget\b/.test(route));
  check("de bel toont hem", /aiBudgetMelding\(/.test(bel));
  check("Beheer toont hem", /aiBudgetMelding\(/.test(beheer));
  const server = readFileSync(join(WORTEL, "lib/google-db/rustige-fout-server.ts"), "utf8");
  check("rustigFoutAntwoord meldt het budget", /code === "ai_budget"\) await meldAiBudget/.test(server));
}

console.log("6. De maandanalyse: de catch-all gaat via de rustige fout");
{
  const maand = readFileSync(join(WORTEL, "app/api/analysis/monthly/route.ts"), "utf8");
  check("monthly: rustigFoutAntwoord in de laatste catch", /return rustigFoutAntwoord\("api\/analysis\/monthly", err\)/.test(maand));
  check("monthly: de job krijgt de rustige zin", /errorMessage: rustigeZin\(err\)/.test(maand));
}

console.log(`\n${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
