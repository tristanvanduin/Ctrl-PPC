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
// de rustige hulpjes tellen niet. Sinds de review van 17 december 2026 ook: de korte vorm `{ error }` in een 4xx
// of 5xx, en een veld van een uitkomst van een lib-functie (`${fout.melding}`, `${b.error}`, `${result.fout}` in
// een sjabloon; `error: uitkomst.melding` of `failed: uitkomst.failed` in een 5xx). De besmetting volgt geen
// functiegrenzen, dus de detector kijkt naar de vorm op de plek waar de uitkomst het antwoord in gaat; een eigen
// tekst van een lib-functie in die vorm staat in UITZONDERINGEN, met reden. Uitzonderingen alleen daar.
// Deel 2 toetst de herkenning (AI-budget, 429, time-out, Google-quotum) en dat er geen modelnaam, URL of id in
// de regel voor de gebruiker of de beheerder komt.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { zonderCommentaar } from "../data-access/upsert-sleutels";
import {
  ALGEMENE_MELDING, FOUT_ZINNEN, antwoordStatus, herkenFout, korteTechnischeRegel, rustigeZin, rustigFoutLichaam, zonderGeheimen,
} from "./rustige-fout";
import { classifyLLMError } from "../analysis/llm-error";
import { alleModellen } from "../analysis/model-registratie";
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
  "app/api/sync/meta/route.ts": [["soort === \"geen_credentials\"", "eigen tekst van draai*Sync bij soort geen_credentials (lib/sync/kanaal-runs.ts: \"...-credentials niet geconfigureerd ... opnieuw koppelen\"), geen externe bron"]],
  "app/api/sync/linkedin/route.ts": [["soort === \"geen_credentials\"", "eigen tekst van draai*Sync bij soort geen_credentials (lib/sync/kanaal-runs.ts: \"...-credentials niet geconfigureerd ... opnieuw koppelen\"), geen externe bron"]],
  "app/api/sync/microsoft/route.ts": [["soort === \"geen_credentials\"", "eigen tekst van draai*Sync bij soort geen_credentials (lib/sync/kanaal-runs.ts: \"...-credentials niet geconfigureerd ... opnieuw koppelen\"), geen externe bron"]],
  "app/api/indeling/bureau/route.ts": [["f?.soort === \"kan_niet\"", "SchrijfFout van soort kan_niet is eigen tekst van lib/indeling/keuze-opslag.ts (welke migratie of welk bureau ontbreekt); soort opslag gaat via rustigFoutAntwoord"]],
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
/** De korte vorm `{ error }` (of `{ ..., error }`): een foutvariabele zonder naam erbij. In een 4xx of 5xx. */
const KORTE_FOUT = /[{,]\s*(error|fout|err|e)\s*[,}]/;
/**
 * Een veld van een uitkomst van een lib-functie (`x.error`, `x.fout`, `x.melding`, `x.reden`) in een sjabloon:
 * `Opslaan mislukt: ${fout.melding}`. Zulke velden dragen vaak `error.message` uit de lib (review 17 december
 * 2026: keuze-opslag, koppelingen, bureaugrens, kanaal-runs); de besmetting volgt geen functiegrenzen, dus de
 * detector kijkt naar de vorm. In elk antwoord en elk foutveld.
 */
const UITKOMST_IN_SJABLOON = /\$\{\s*[\w.?!]+\.(error|fout|melding|reden|oorzaak)\b/;
/** Hetzelfde veld als kale waarde in een 5xx-antwoord (`{ error: uitkomst.melding }, { status: 502 }`). */
const UITKOMST_IN_5XX = /\b(error|errorMessage|detail|fout|melding|failed|fouten)\s*:\s*[\w?!]+(?:\.[\w?!]+)*\.(error|fout|melding|reden|oorzaak|failed|fouten)\b/;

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
      : UITKOMST_IN_SJABLOON.test(args) ? "veld van een lib-uitkomst in een sjabloon in het antwoord"
      : status >= 500 && KALE_FOUT.test(args) ? "kale foutvariabele in een 5xx-antwoord"
      : status >= 400 && KORTE_FOUT.test(args) ? "kale foutvariabele (korte vorm) in een foutantwoord"
      : status >= 500 && UITKOMST_IN_5XX.test(args) ? "veld van een lib-uitkomst in een 5xx-antwoord"
      : null;
    if (waarom) uit.push({ regel: regelVan(m.index!), tekst: `${regelTekst(m.index!)} ${args.replace(/\s+/g, " ").slice(0, 160)}${b ? ` <= ${b.toewijzing}` : ""}`, waarom });
  }
  // 2. Foutvelden elders (resultaatlijsten, markProgressFailed, metadata).
  for (const m of tekst.matchAll(FOUTVELD)) {
    const waarde = m[2];
    const b = besmetIn(waarde, m.index!);
    if (RAUW.test(waarde) || b || UITKOMST_IN_SJABLOON.test(waarde)) {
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
  // Elke vorm apart (review H2: met twee vormen samen en ">= 1" bleef de korte vorm ongezien).
  check("kale Supabase-fout in een 500, korte vorm", vind(`if (error) return Response.json({ error }, { status: 500 });`) === 1);
  check("kale Supabase-fout in een 500, lange vorm", vind(`if (error) return Response.json({ error: error }, { status: 500 });`) === 1);
  check("korte vorm naast andere velden", vind(`return Response.json({ ok: false, error }, { status: 502 });`) === 1);
  check("korte vorm in een 4xx", vind(`if (error) return Response.json({ error }, { status: 409 });`) === 1);
  check("veld van een lib-uitkomst in een sjabloon", vind("if (fout) return Response.json({ error: `Opslaan mislukt: ${fout.melding}` }, { status: 500 });") === 1);
  check("veld van een lib-uitkomst in een sjabloon, ook in een 4xx", vind("return Response.json({ error: `Bureau niet te lezen: ${b.error}` }, { status: 409 });") === 1);
  check("veld van een lib-uitkomst als kale waarde in een 5xx", vind(`if (x) return Response.json({ error: uitkomst.melding }, { status: 502 });`) === 1);
  check("de lijst met mislukte onderdelen van een lib-uitkomst in een 5xx", vind(`if (!uitkomst.ok) return Response.json({ ...body, failed: uitkomst.failed }, { status: 502 });`) === 1);
  check("result.fout met een standaard in een sjabloon", vind("return Response.json({ error: `${result.fout ?? \"Ontkoppelen mislukt\"}.`, revoke }, { status: 500 });") === 1);
  check("veld van een lib-uitkomst in een foutveld", vind("await markProgressFailed(sb, { jobId, errorMessage: `Indeling niet te lezen: ${indeling.fout}` });") === 1);
  check("een eigen weigering in een 4xx telt niet", vind(`if (toegang) return Response.json({ error: toegang.error }, { status: toegang.status });\nreturn Response.json({ error: besluit.fout }, { status: 403 });`) === 0);
  check("een 2xx met een gewoon veld error telt niet", vind(`return Response.json({ ok: true, error });`) === 0);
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
  // Review M1 (17 december 2026): verkeerde oordelen, nagelopen met een losse probe.
  const orQuota = new Error('OpenRouter 429: {"error":{"message":"quota exceeded for this model"}}');
  check("M1: een OpenRouter 429 met 'quota exceeded' is rate_limit, niet het Google-quotum", herkenFout(orQuota)?.code === "rate_limit", JSON.stringify(herkenFout(orQuota)));
  const rechten = new Error("OpenRouter 403: Your account has insufficient permissions for this model");
  check("M1: 'insufficient permissions' is geen budget", herkenFout(rechten)?.code !== "ai_budget", JSON.stringify(herkenFout(rechten)));
  check("M1: en llm-error leest hem ook niet als budget (één oordeel)", classifyLLMError(rechten).type === "permission", classifyLLMError(rechten).type);
  const inFlight = new Error('OpenRouter 402: {"error":{"message":"Too many concurrent requests","metadata":{"limit_source":"openrouter_in_flight_budget"}}}');
  check("M1: een 402 op het in-flight-budget is tijdelijk (rate_limit), geen budget", herkenFout(inFlight)?.code === "rate_limit", JSON.stringify(herkenFout(inFlight)));
  const dubbel = { code: "23505", message: "duplicate key value violates unique constraint \"x_pkey\"", details: "Key (id)=(429) already exists." };
  check("M1: 429 in de details van een Supabase-fout is geen rate limit", herkenFout(dubbel) === null, JSON.stringify(herkenFout(dubbel)));
  check("M1: ook niet als waarde in de melding zelf", herkenFout(new Error("Key (id)=(429) already exists.")) === null);
  check("M1: een kortetermijnquotum van Google (429) blijft rate_limit", herkenFout(new Error("Google Ads API error (429): RESOURCE_TEMPORARILY_EXHAUSTED"))?.code === "rate_limit");
  check("M1: het dagquotum volgt dagquotumOp", herkenFout(new Error("Google Ads API error (429): RESOURCE_EXHAUSTED Retry in 61211 seconds"))?.code === "google_quotum");
  check("M1: de status van een bekend geval vervangt alleen de algemene 500", antwoordStatus(500, herkenFout(new Error("OpenRouter 429: slow"))) === 429);
  check("M1: een bewuste 409 (partial) blijft 409", antwoordStatus(409, herkenFout(new Error("OpenRouter 429: slow"))) === 409);
  check("M1: een 502 blijft 502", antwoordStatus(502, herkenFout(new Error("request timed out"))) === 502);
  check("M1: zonder bekend geval de status van de route", antwoordStatus(500, null) === 500);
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
  // Review M2: modelnamen zonder schuine streep, geheimen als parameter, en geen [model] voor gewone paden.
  // De modelnamen komen uit de registratie: in deze test staat er geen.
  const ids = alleModellen();
  check("M2: de registratie heeft modellen", ids.length > 0);
  for (const id of ids) {
    const naam = id.includes("/") ? id.slice(id.indexOf("/") + 1) : id;
    const familie = naam.replace(/[-.:_]?\d.*$/, "");
    const regels = [
      zonderGeheimen(`Leeg antwoord van ${naam} na 3 pogingen`),
      zonderGeheimen(`fout bij ${id}: leeg`),
      ...(familie.length >= 3 ? [zonderGeheimen(`Leeg antwoord van ${familie}-9.9 na 3 pogingen`)] : []),
    ];
    check(`M2: geen modelnaam uit de registratie (${regels.length} vormen)`, regels.every((r) => !r.includes(naam) && !r.includes(id) && !(familie.length >= 3 && r.includes(`${familie}-9.9`))), regels.join(" | "));
  }
  const tokens = zonderGeheimen("access_token=EAABwzLixnjYBO1234abcd failed; client_secret=Abc~123xyz invalid; refresh_token: 1//0gAbCdEfGhIjKlMn; apikey=abc123def; ya29.a0AfH6SMBx");
  check("M2: geen token of geheim als parameter", !/EAABwz|Abc~123xyz|1\/\/0gAb|abc123def|ya29\.a0/.test(tokens), tokens);
  check("M2: een Meta-token zonder parameter", !/EAABwz/.test(zonderGeheimen("Graph: invalid token EAABwzLixnjYBO1234abcdEFGH")));
  check("M2: een lange willekeurige reeks", !/Zx9/.test(zonderGeheimen("sleutel Zx9kQ2mN7pL4vB8cR1tY6wE3uI0oA5sD verlopen")));
  const paden = zonderGeheimen("dagstand t/m gisteren, sync/cron gaf 500 voor customers/1234567890");
  check("M2: t/m, sync/cron en customers/1234567890 blijven staan", /t\/m/.test(paden) && /sync\/cron/.test(paden) && /customers\/1234567890/.test(paden), paden);
  check("M2: aanbieder/model-x blijft weg", !/model-x/.test(zonderGeheimen("leeg antwoord van aanbieder/model-x-1.5")));
  check("korteTechnischeRegel: een Supabase-object geeft zijn melding, niet de JSON", korteTechnischeRegel({ code: "42P01", message: "relation x does not exist", details: null }) === "42P01: relation x does not exist", korteTechnischeRegel({ code: "42P01", message: "relation x does not exist" }));
  check("de vaste zinnen noemen geen aanbieder, status of quotumgetal", Object.values(FOUT_ZINNEN).every((z) => !/OpenRouter|Google Ads API|\d{3}|quota|RESOURCE/.test(z)));
}

console.log("5. De melding voor de platformbeheerder");
{
  check("één sleutel per UTC-dag", aiBudgetDedupeSleutel(new Date("2026-12-17T23:59:00Z")) === aiBudgetDedupeSleutel(new Date("2026-12-17T00:01:00Z")) && aiBudgetDedupeSleutel(new Date("2026-12-17T00:01:00Z")) !== aiBudgetDedupeSleutel(new Date("2026-12-18T00:01:00Z")));
  const m = aiBudgetMelding("2026-12-17T10:00:00Z");
  check("een rode melding naar Beheer", m !== null && m.severity === "critical" && m.href === "/admin" && /maandbudget/.test(m.message), JSON.stringify(m));
  check("zonder stand geen melding", aiBudgetMelding(null) === null && aiBudgetMelding("onzin") === null);
  check("L1: de melding noemt de eerste weigering van die dag, niet de laatste", /eerste weigering/.test(m?.message ?? "") && !/laatst/.test(m?.message ?? ""), m?.message);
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
