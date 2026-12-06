// De meting van WEEKLY_COMPACT (voorstel 4 en 7, docs/ai-kosten-besparing-2026-12.md): weekly
// stap 3 van Meta, LinkedIn en Microsoft met de weekvergelijking in code in plaats van 60 dagen
// dagrijen. De code staat in lib/analysis/weekly-compact.ts, standaard UIT.
//
// Dit script roept NOOIT een model aan. Het leest de database (via scripts/supabase-sql.mjs) en
// schrijft bestanden. De betaalde runs doet scripts/proefbank.ts --vastleggen; zie het meetplan
// hieronder.
//
// ── GRATIS ──────────────────────────────────────────────────────────────────
//
//   tsx --tsconfig ./tsconfig.json scripts/meet-weekly-compact.ts --herbouw [--sets a,b] [--fixtures-bestand pad.json]
//
//     Neemt de vastgelegde weekly-sets van Meta, LinkedIn en Microsoft (standaard die van
//     6 december 2026), ontleedt stap 3 en bouwt hem opnieuw op: zonder schakelaar moet hij byte
//     voor byte gelijk zijn aan de vastgelegde prompt (anders zegt de rest niets), met schakelaar
//     telt hij tekens en geschatte tokens en toetst hij uit de TEKST terug of elke kolom, elke
//     dagwaarde van de laatste 14 dagen en elke weeksom over het hele venster er staat. Exit 1 bij
//     een verschil of een probleem.
//
// ── HET MEETPLAN (kost geld: alleen met akkoord van de eigenaar) ────────────
//
//   Stap 3 AFGESPEELD op vaste invoer, niet in verse runs. Een verse weekly leest de open punten van
//   eerdere runs van dezelfde dag (sop_recommendations zonder datumgrens) en de maandoverdracht van
//   dat moment, en draait stap 1 en 2 opnieuw: een reeks "uit, dan aan" gaf de aan-runs de
//   bevindingen van de uit-runs mee. Afspelen geeft beide varianten dezelfde stap 1, stap 2 en
//   context uit één vastgelegde run; zie de kop van lib/eval/weekly-compact-afspelen.ts.
//
//   Schatting (gratis, roept geen model aan; haalt alleen de publieke prijslijsten op):
//     tsx --tsconfig ./tsconfig.json scripts/meet-weekly-compact.ts --afspelen
//   Draaien:
//     tsx --tsconfig ./tsconfig.json scripts/meet-weekly-compact.ts --afspelen --bevestig-kosten --max-euro 3 --uit <map>
//   Opties: --sets a,b (standaard de schone Meta- en LinkedIn-set van 6 december), --herhalingen 3,
//   --zaad, --modellijst/--zdrlijst pad.json, --sta-context-toe (een set met open punten van de dag
//   zelf; standaard geweigerd). Geen server, geen CRON_SECRET: het roept het model rechtstreeks aan
//   zoals de proefbank, met OPENROUTER_API_KEY.
//
//   Daarna (gratis): lees <map>/blind/ zonder de sleutel, vul <map>/oordelen.json in (per paar
//   beter A, B of gelijk, en per tekst hoeveel acties KRITIEK/HOOG/MEDIUM van de andere ontbreken),
//   en dan:
//     tsx --tsconfig ./tsconfig.json scripts/meet-weekly-compact.ts --beslis <map>
//   GESLAAGD per kanaal alleen als elke regel ja is (beslisAfspelen).
//
// ── AANVULLEND: verse runs (niet de beslissing) ─────────────────────────────
//
//   --bewaar, --blind en --samenvatting horen bij verse runs via scripts/proefbank.ts --vastleggen
//   (CRON_SECRET nodig). Die meten de hele keten en zijn NIET gepaard (zie hierboven); alleen als
//   controle achteraf, en dan om en om uit en aan, zonder maand- of biweekly-run ertussen.

import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  ontleedStap3, herbouwStap3, vindAccountType, eersteVerschil, controleerVolledigheid, kanaalVanSopType,
  maakBlindeParen, actiesUitStap3, OUDE_CAMPAGNEKOP,
} from "../lib/eval/weekly-compact-meting";
import { buildWeeklyStep3Prompt } from "../lib/prompts/sop-prompts";
import { addDays } from "../lib/reporting-date";
import { bouwBronFeiten, toetsTekst } from "../lib/analysis/brondata-toets";
import { scoorTegenScenarios, kanalenVanSopType, cadansVanSopType } from "../lib/eval/demo-scenarios";
import { getSupabase, getOpenRouterKey } from "../lib/analysis/helpers";
import { callProefModel } from "../lib/analysis/llm-router";
import { recordUsage, USD_PER_EUR } from "../lib/analysis/o2-targets-cost";
import { schattingsprijzenUsd } from "../lib/analysis/model-registratie";
import {
  schatKosten, kostenrem, maakKostenteller, prijsVoor, prijzenUitModellijst, prijzenUitZdrLijst, deelnemerNaam,
} from "../lib/eval/proefbank";
import type { VastgelegdeAanroep } from "../lib/eval/vastlegging";
import {
  bereidPaarVoor, huidigeDeelnemer, planVoorAfspelen, speelAf, beslisAfspelen, afspeelRapport,
  type AfspeelPaar, type AfspeelRun, type BlindOordeel,
} from "../lib/eval/weekly-compact-afspelen";

// Dezelfde .env.local-lezing als scripts/proefbank.ts: de sleutel en de database voor --afspelen.
for (const regel of (() => { try { return readFileSync(".env.local", "utf8").split("\n"); } catch { return []; } })()) {
  const i = regel.indexOf("=");
  if (i <= 0 || regel.trimStart().startsWith("#")) continue;
  const naam = regel.slice(0, i).trim();
  if (process.env[naam] === undefined) process.env[naam] = regel.slice(i + 1).trim();
}

const argv = process.argv.slice(2);
const heeft = (naam: string) => argv.includes(`--${naam}`);
const arg = (naam: string): string | null => {
  const i = argv.indexOf(`--${naam}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : null;
};
const stop = (melding: string): never => { console.error(melding); process.exit(2); };

/**
 * Tekens per token, gemeten op de vastgelegde stap 3 van 6 december 2026: 99.713 tekens tegen
 * 53.951 prompt_tokens (Meta), 103.210 tegen 56.339 (LinkedIn) in llm_usage. Een schatting: een
 * compacte tabel heeft meer cijfers per regel en kan anders tokeniseren.
 */
const TEKENS_PER_TOKEN = 1.84;

const STANDAARD_SETS = [
  "demo-greentech:proefbank-weekly-meta_ads-2026-12-06T00:09:44",
  "demo-greentech:proefbank-weekly-meta_ads-2026-12-06T01:33:54",
  "demo-greentech:proefbank-weekly-linkedin_ads-2026-12-06T00:26:03",
  "demo-greentech:proefbank-weekly-linkedin_ads-2026-12-06T01:42:15",
  "demo-greentech:proefbank-weekly-microsoft_ads-2026-12-06T00:54:28",
  "demo-greentech:proefbank-weekly-microsoft_ads-2026-12-06T02:01:48",
];

type FixtureRij = { fixture_set: string; step: number; payload: Record<string, unknown> };

async function sql(query: string): Promise<Array<Record<string, unknown>>> {
  const m = await import("./supabase-sql.mjs");
  return (await m.sql(query)) as Array<Record<string, unknown>>;
}

const veilig = (s: string) => { if (!/^[a-z0-9:_.\-TZ]+$/i.test(s)) stop(`Ongeldige naam: ${s}`); return s; };

async function laadFixtures(sets: string[]): Promise<FixtureRij[]> {
  const pad = arg("fixtures-bestand");
  if (pad) return (JSON.parse(readFileSync(pad, "utf8")) as FixtureRij[]).filter((r) => sets.includes(r.fixture_set));
  const lijst = sets.map((s) => `'${veilig(s)}'`).join(",");
  return (await sql(`select fixture_set, step, payload from eval_fixtures where fixture_set in (${lijst}) and step in (3, 4) order by fixture_set, step`)) as FixtureRij[];
}

async function herbouw(): Promise<void> {
  const sets = (arg("sets") ?? STANDAARD_SETS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const rijen = await laadFixtures(sets);
  let fouten = 0;
  const tabel: string[] = ["| set | kanaal | uit: tekens | aan: tekens | uit: ~tokens | aan: ~tokens | verschil | systemprompt aan |", "|---|---|---|---|---|---|---|---|"];
  for (const set of sets) {
    const s3 = rijen.find((r) => r.fixture_set === set && r.step === 3)?.payload;
    const s4 = rijen.find((r) => r.fixture_set === set && r.step === 4)?.payload;
    if (!s3 || !s4) { console.error(`${set}: stap 3 of 4 ontbreekt`); fouten++; continue; }
    const kanaal = kanaalVanSopType(String(s3.sopType));
    if (!kanaal) { console.error(`${set}: ${s3.sopType} is geen Meta/LinkedIn/Microsoft-weekly`); fouten++; continue; }
    const bron = ((s4.controle as { bronFeiten?: unknown[] } | null)?.bronFeiten ?? []) as unknown[];
    const invoer = ontleedStap3(kanaal, String(s3.userMessage), bron);
    if ("fout" in invoer) { console.error(`${set}: ${invoer.fout}`); fouten++; continue; }

    const uit = herbouwStap3(invoer, false);
    const verschil = eersteVerschil(uit.userMessage, String(s3.userMessage));
    if (verschil) { console.error(`${set}: userMessage zonder schakelaar wijkt af, ${verschil}`); fouten++; continue; }
    const type = vindAccountType(kanaal, invoer.goalsSection, String(s3.systemPrompt));
    if (!type) { console.error(`${set}: systemprompt zonder schakelaar wijkt af van de vastgelegde (geen accounttype past)`); fouten++; continue; }

    const aan = herbouwStap3(invoer, true);
    const problemen = controleerVolledigheid(invoer.campagneRijen, aan.userMessage);
    for (const p of problemen) console.error(`${set}: ${p}`);
    fouten += problemen.length;
    const sysAan = buildWeeklyStep3Prompt(invoer.goalsSection, type, kanaal, { compact: true });
    const sysUit = String(s3.systemPrompt);
    const tUit = (uit.userMessage.length + sysUit.length) / TEKENS_PER_TOKEN;
    const tAan = (aan.userMessage.length + sysAan.length) / TEKENS_PER_TOKEN;
    tabel.push(`| ${set.slice(set.indexOf(":") + 1)} | ${kanaal} | ${uit.userMessage.length} | ${aan.userMessage.length} | ${Math.round(tUit)} | ${Math.round(tAan)} | ${Math.round(tAan - tUit)} (${Math.round(((tAan - tUit) / tUit) * 100)}%) | ${sysAan.length - sysUit.length >= 0 ? "+" : ""}${sysAan.length - sysUit.length} tekens |`);

    const uitMap = arg("uit");
    if (uitMap) {
      mkdirSync(uitMap, { recursive: true });
      const naam = set.replace(/[^a-z0-9_-]+/gi, "_");
      writeFileSync(join(uitMap, `${naam}-uit.txt`), `${sysUit}\n\n=====\n\n${uit.userMessage}`);
      writeFileSync(join(uitMap, `${naam}-aan.txt`), `${sysAan}\n\n=====\n\n${aan.userMessage}`);
    }
  }
  console.log("Tokens geschat met", TEKENS_PER_TOKEN, "tekens per token (systemprompt + userMessage).");
  console.log(tabel.join("\n"));
  console.log(fouten === 0 ? "\nHERBOUW KLOPT: zonder schakelaar byte voor byte gelijk, met schakelaar niets kwijt." : `\n${fouten} PROBLEMEN`);
  process.exit(fouten === 0 ? 0 : 1);
}

// ── De vastgelegde invoer voor lib/analysis/__weekly_compact_test.ts ─────────
//
//   ... --maak-testfixture lib/analysis/__weekly_compact_vastgelegd.json [--sets a,b,c]
//
// Per kanaal één vastgelegde stap 3, ingekort tot de laatste 16 dagen campagnerijen: de rijen
// ervoor gaan uit de brondata EN de bijbehorende regels uit de vastgelegde tabel, verder blijft de
// prompt zoals hij was. 16 dagen is genoeg voor beide weken plus een dag ervoor; het hele venster
// zou de test een halve megabyte maken. De volledige vergelijking doet --herbouw.

const TESTFIXTURE_SETS = [STANDAARD_SETS[1], STANDAARD_SETS[3], STANDAARD_SETS[5]];

async function maakTestfixture(): Promise<void> {
  const pad = arg("maak-testfixture") ?? stop("--maak-testfixture <pad.json>");
  const sets = (arg("sets") ?? TESTFIXTURE_SETS.join(",")).split(",").map((x) => x.trim());
  const rijen = await laadFixtures(sets);
  const uit: unknown[] = [];
  for (const set of sets) {
    const s3 = rijen.find((r) => r.fixture_set === set && r.step === 3)?.payload;
    const s4 = rijen.find((r) => r.fixture_set === set && r.step === 4)?.payload;
    if (!s3 || !s4) stop(`${set}: stap 3 of 4 ontbreekt`);
    const kanaal = kanaalVanSopType(String(s3!.sopType)) ?? stop(`${set}: geen weekly van Meta/LinkedIn/Microsoft`);
    const bron = ((s4!.controle as { bronFeiten?: unknown[] }).bronFeiten ?? []) as unknown[];
    const invoer = ontleedStap3(kanaal, String(s3!.userMessage), bron);
    if ("fout" in invoer) stop(`${set}: ${invoer.fout}`);
    const inv = invoer as Exclude<typeof invoer, { fout: string }>;
    const type = vindAccountType(kanaal, inv.goalsSection, String(s3!.systemPrompt)) ?? stop(`${set}: geen accounttype past`);

    const anker = inv.campagneRijen.map((r) => String(r.date)).reduce((a, b) => (b > a ? b : a));
    const grens = addDays(anker, -15);
    const houd = inv.campagneRijen.map((r) => String(r.date) >= grens);
    const um = String(s3!.userMessage);
    const kopAt = um.lastIndexOf(`\n\n${OUDE_CAMPAGNEKOP}`) + 2 + OUDE_CAMPAGNEKOP.length;
    const eind = um.indexOf("\n```", kopAt);
    const regels = um.slice(kopAt, eind).split("\n");
    const kopRegels = regels[0].startsWith("Tab-gescheiden.") ? 2 : 1;
    const data = regels.slice(kopRegels);
    if (data.length !== houd.length) stop(`${set}: ${data.length} tabelregels tegen ${houd.length} rijen`);
    const ingekort = [...regels.slice(0, kopRegels), ...data.filter((_, i) => houd[i])].join("\n");
    const kolommen = [...new Set(inv.campagneRijen.flatMap((r) => Object.keys(r)))];
    uit.push({
      fixtureSet: set, kanaal, accountType: type,
      systemPrompt: s3!.systemPrompt,
      userMessage: um.slice(0, kopAt) + ingekort + um.slice(eind),
      goalsSection: inv.goalsSection,
      campagnes: { kolommen, rijen: inv.campagneRijen.filter((_, i) => houd[i]).map((r) => kolommen.map((k) => (k in r ? r[k] : "__ontbreekt__"))) },
      instellingen: inv.instellingen,
      impressieaandeel: inv.impressieaandeel ?? null,
    });
  }
  writeFileSync(pad, `${JSON.stringify(uit)}\n`);
  console.log(`Geschreven: ${pad}`);
}

// ── De betaalde meting: per run bewaren, blind maken, samenvatten ───────────

const SOP: Record<string, string> = { meta_ads: "meta_weekly", linkedin_ads: "linkedin_weekly", microsoft_ads: "microsoft_weekly" };

async function bewaar(): Promise<void> {
  const map = arg("bewaar") ?? stop("--bewaar <map>");
  const kanaal = arg("kanaal") ?? stop("--kanaal meta_ads|linkedin_ads|microsoft_ads");
  const variant = arg("variant");
  if (variant !== "uit" && variant !== "aan") stop("--variant uit|aan");
  const sopType = SOP[kanaal] ?? stop(`--kanaal kent ${Object.keys(SOP).join(", ")}`);
  const klant = veilig(arg("klant") ?? "demo-greentech");

  // De set van de laatste vastlegging van dit kanaal, met de prompt van stap 3 als bewijs van de variant.
  const [set] = await sql(`select fixture_set, created_at, payload->>'userMessage' as um from eval_fixtures
    where fixture_set like '${klant}:proefbank-weekly-${veilig(kanaal)}-%' and step = 3 order by created_at desc limit 1`);
  if (!set) stop("Geen vastgelegde weekly-set voor dit kanaal.");
  const isAan = String(set.um).includes("## Weekvergelijking per campagne");
  if (isAan !== (variant === "aan")) stop(`De laatste set (${set.fixture_set}) is ${isAan ? "AAN" : "UIT"}, niet ${variant}: draait de server met de juiste WEEKLY_COMPACT?`);
  const [s4] = await sql(`select payload->'controle'->'bronFeiten' as bron from eval_fixtures where fixture_set = '${veilig(String(set.fixture_set))}' and step = 4`);

  const [job] = await sql(`select job_id, status, started_at, metadata,
      abs(extract(epoch from started_at - (select min(created_at) from eval_fixtures where fixture_set = '${veilig(String(set.fixture_set))}'))) / 60 as minuten
    from generation_jobs
    where client_id = '${klant}' and metadata->>'sop_type' = '${sopType}' order by started_at desc limit 1`);
  // De laatste job moet de run van deze set zijn; draaide er intussen een andere weekly van dit
  // kanaal (een knop, een tweede sessie), dan zou de uitvoer van die run onder deze variant komen.
  const verschilMin = job ? Number(job.minuten) : Infinity;
  if (!(verschilMin <= 20)) stop(`De laatste ${sopType}-job (${job?.job_id ?? "geen"}) hoort niet bij set ${set.fixture_set} (${Math.round(verschilMin)} minuten ertussen).`);
  const stappen = await sql(`select step_number, section, output from sop_analysis_output
    where client_id = '${klant}' and sop_type = '${sopType}' and step_number is not null
      and analysis_date = (select max(analysis_date) from sop_analysis_output where client_id = '${klant}' and sop_type = '${sopType}')
    order by step_number`);
  const gebruik = job ? await sql(`select call_label, prompt_tokens, completion_tokens, cost_eur from llm_usage where run_key = '${veilig(String(job.job_id))}' order by created_at`) : [];

  mkdirSync(map, { recursive: true });
  const n = readdirSync(map).filter((f) => f.startsWith(`${kanaal}-${variant}-`) && f.endsWith(".json")).length + 1;
  const basis = join(map, `${kanaal}-${variant}-${n}`);
  const tekst = stappen.filter((s) => Number(s.step_number) <= 3).map((s) => `## Stap ${s.step_number}: ${s.section}\n\n${s.output}`).join("\n\n");
  writeFileSync(`${basis}.md`, tekst);
  writeFileSync(`${basis}.json`, JSON.stringify({
    kanaal, variant, sopType, fixtureSet: set.fixture_set, job, gebruik,
    stap3: stappen.find((s) => Number(s.step_number) === 3)?.output ?? null,
    bronFeiten: s4?.bron ?? null,
  }, null, 2));
  console.log(`Bewaard: ${basis}.md en .json (set ${set.fixture_set}, job ${job?.job_id ?? "?"}, ${job?.status ?? "?"})`);
}

type Run = { kanaal: string; variant: "uit" | "aan"; label: string; stap3: string; tekst: string; meta: Record<string, unknown> };

function leesRuns(map: string): Run[] {
  if (!existsSync(map)) stop(`${map} bestaat niet`);
  return readdirSync(map).filter((f) => /-(uit|aan)-\d+\.json$/.test(f)).sort().map((f) => {
    const meta = JSON.parse(readFileSync(join(map, f), "utf8")) as Record<string, unknown>;
    return {
      kanaal: String(meta.kanaal), variant: meta.variant as "uit" | "aan", label: f.replace(/\.json$/, ""),
      stap3: String(meta.stap3 ?? ""), tekst: readFileSync(join(map, f.replace(/\.json$/, ".md")), "utf8"), meta,
    };
  });
}

function blind(): void {
  const map = arg("blind") ?? stop("--blind <map>");
  const paren = maakBlindeParen(leesRuns(map), arg("zaad") ?? map);
  mkdirSync(join(map, "blind"), { recursive: true });
  for (const p of paren) writeFileSync(join(map, "blind", p.bestand), p.tekst);
  writeFileSync(join(map, "sleutel-blind.json"), JSON.stringify(Object.fromEntries(paren.map((p) => [p.bestand, p.sleutel])), null, 2));
  console.log(`${paren.length} paren in ${join(map, "blind")}; de sleutel staat in sleutel-blind.json. Lees eerst de paren.`);
}

function samenvatting(): void {
  const map = arg("samenvatting") ?? stop("--samenvatting <map>");
  const regels = ["| run | afgerond | stap 3 prompt_tokens | stap 3 completion | run € | gevonden | gemist | vals | per scenario | niet herleidbaar in stap 3 | bevindingen niet herleidbaar | cijfers niet herleidbaar | acties K/H/M |", "|---|---|---|---|---|---|---|---|---|---|---|---|---|"];
  for (const r of leesRuns(map)) {
    const sop = SOP[r.kanaal];
    const uitslag = scoorTegenScenarios(r.tekst, { kanalen: kanalenVanSopType(sop), cadans: cadansVanSopType(sop) });
    const perScenario = uitslag.scenarios.filter((s) => s.status !== "buiten bereik").map((s) => `${s.id}:${s.status}`).join(" ");
    const gebruik = (r.meta.gebruik ?? []) as Array<Record<string, unknown>>;
    const s3 = gebruik.find((g) => String(g.call_label).includes("step-3"));
    const euro = gebruik.reduce((t, g) => t + Number(g.cost_eur ?? 0), 0);
    const job = (r.meta.job ?? {}) as Record<string, unknown>;
    const brondata = ((job.metadata as Record<string, unknown> | undefined)?.brondata ?? {}) as Record<string, unknown>;
    const feiten = bouwBronFeiten((r.meta.bronFeiten ?? []) as unknown[]);
    const nietHerleidbaar = toetsTekst(r.stap3, feiten).filter((c) => !c.herleidbaar).length;
    const acties = actiesUitStap3(r.stap3);
    const tel = (p: string) => acties.filter((a) => a.prioriteit === p).length;
    regels.push(`| ${r.label} | ${job.status ?? "?"} | ${s3?.prompt_tokens ?? "?"} | ${s3?.completion_tokens ?? "?"} | ${euro.toFixed(3)} | ${uitslag.gevonden} | ${uitslag.gemist} | ${uitslag.vals} | ${perScenario} | ${nietHerleidbaar} | ${brondata.bevindingenNietHerleidbaar ?? "?"} | ${brondata.cijfersNietHerleidbaar ?? "?"} | ${tel("KRITIEK")}/${tel("HOOG")}/${tel("MEDIUM")} |`);
  }
  const uit = regels.join("\n");
  writeFileSync(join(map, "samenvatting.md"), uit);
  console.log(uit);
}

// ── Afspelen: de beslissende meting ─────────────────────────────────────────

/**
 * De sets zonder open punten van de dag zelf (gecontroleerd met telOpenPuntenVanDag): de Meta-set
 * van 01:33 had er acht uit de run van 00:09, waaronder de stap bij Blog Traffic die de compacte
 * tabel moet dragen. Microsoft kan erbij met --sets (00:54 is ook schoon).
 */
const AFSPEEL_SETS = [STANDAARD_SETS[0], STANDAARD_SETS[2]];

async function afspelenModus(): Promise<void> {
  const sets = (arg("sets") ?? AFSPEEL_SETS.join(",")).split(",").map((x) => x.trim()).filter(Boolean);
  const herhalingen = Number(arg("herhalingen") ?? "3");
  if (!Number.isInteger(herhalingen) || herhalingen < 1) stop("--herhalingen moet een positief geheel getal zijn.");
  const maxEuroArg = arg("max-euro");
  const maxEuro = maxEuroArg === null ? null : Number(maxEuroArg.replace(",", "."));
  const bevestigd = heeft("bevestig-kosten");
  const apiKey = getOpenRouterKey() ?? "";
  if (bevestigd && !apiKey) stop("OPENROUTER_API_KEY ontbreekt.");

  const rijen = await laadFixtures(sets);
  const paren: AfspeelPaar[] = [];
  for (const set of sets) {
    const s3 = rijen.find((r) => r.fixture_set === set && r.step === 3)?.payload as VastgelegdeAanroep | undefined;
    const s4 = rijen.find((r) => r.fixture_set === set && r.step === 4)?.payload;
    if (!s3 || !s4) stop(`${set}: stap 3 of 4 ontbreekt`);
    if (s3!.versie !== 2) stop(`${set}: vastgelegd vóór versie 2; leg opnieuw vast.`);
    const bron = ((s4!.controle as { bronFeiten?: unknown[] } | null)?.bronFeiten ?? []) as unknown[];
    const p = bereidPaarVoor(set, s3!, bron);
    if ("fout" in p) stop(`${set}: ${p.fout}`);
    const paar = p as AfspeelPaar;
    if (paar.openPuntenVanDag > 0 && !heeft("sta-context-toe")) {
      stop(`${set}: ${paar.openPuntenVanDag} open punten uit een run van dezelfde dag in de context. Die bevindingen kan het model overnemen in plaats van uit de tabel halen; kies een andere set of geef --sta-context-toe.`);
    }
    paren.push(paar);
  }
  const niveaus = [...new Set(paren.map((p) => p.uit.payload.niveau))];
  const beleiden = [...new Set(paren.map((p) => p.uit.payload.databeleid))];
  if (niveaus.length !== 1 || beleiden.length !== 1) stop(`De sets hebben niet één niveau en beleid: ${niveaus.join(", ")} / ${beleiden.join(", ")}.`);
  const deelnemer = huidigeDeelnemer(niveaus[0], beleiden[0]);
  for (const p of paren) {
    if (p.uit.payload.model !== deelnemer.keuze.model) console.log(`Let op: ${p.fixtureSet} is vastgelegd met een ander hoofdmodel dan het huidige; beide varianten spelen op het huidige (${deelnemerNaam(deelnemer)}).`);
  }

  const plan = planVoorAfspelen(paren, deelnemer, herhalingen);
  const lijst = prijzenUitModellijst(await publiekeLijst("modellijst", "https://openrouter.ai/api/v1/models"));
  const zdr = prijzenUitZdrLijst(await publiekeLijst("zdrlijst", "https://openrouter.ai/api/v1/endpoints/zdr"), beleiden[0]);
  const schatting = schatKosten(plan, lijst, schattingsprijzenUsd(), zdr);
  console.log(`${paren.length} set(s) x 2 varianten x ${herhalingen} herhalingen = ${plan.aanroepen.length} aanroepen van stap 3 op ${niveaus[0]} (${deelnemerNaam(deelnemer)}), beleid ${beleiden[0]}.`);
  for (const p of paren) console.log(`  ${p.fixtureSet}: uit ${p.uit.payload.userMessage.length} tekens, aan ${p.aan.payload.userMessage.length} tekens`);
  console.log(`Kostenschatting (BOVENGRENS, zoals de proefbank: elk antwoord en elke denkruimte vol, per aanroep alle HTTP-pogingen, duurste endpoint onder het beleid): ${schatting.bovengrensEur == null ? "niet te maken" : `€ ${schatting.bovengrensEur.toFixed(2)}`}.`);
  const rem = kostenrem({ schatting, bevestigd, maxEuro });
  console.log(rem.reden);
  if (!rem.mag) process.exit(2);

  const map = arg("uit") ?? stop("--uit <map>: waar de uitvoer, de blinde paren en het rapport komen.");
  const zaad = arg("zaad") ?? map;
  const gemaakt = new Date().toISOString();
  const teller = maakKostenteller(maxEuro!, (model) => prijsVoor(model, lijst, schattingsprijzenUsd(), zdr));
  const supabase = getSupabase();
  const { runs, gestopt } = await speelAf({ paren, deelnemer, herhalingen, zaad, runKey: `weekly-compact:${gemaakt}` }, {
    roep: (keuze, opts) => callProefModel(keuze, opts),
    // Elke aanroep in llm_usage (sop_type eval), zoals de proefbank.
    registreer: supabase ? (rij) => recordUsage(supabase, rij) : undefined,
    apiKey,
    teller,
  });
  if (gestopt) console.log(gestopt);
  console.log(`Besteed volgens de lopende rem: € ${(teller.besteedUsd() / USD_PER_EUR).toFixed(2)} (ongeveer; llm_usage heeft het exacte bedrag).`);
  // Per kanaal: sets van dat kanaal x herhalingen. Uit de opdracht, niet uit de runs: een run die op
  // het plafond stopte, mag niet als volledig tellen.
  const perVariant = Math.max(...[...new Set(paren.map((p) => p.kanaal))].map((k) => paren.filter((p) => p.kanaal === k).length)) * herhalingen;
  schrijfAfspeelUitvoer(map, runs, zaad, perVariant, [`Gemaakt ${gemaakt}. Sets: ${sets.join(", ")}. Herhalingen: ${herhalingen}.${gestopt ? ` GESTOPT: ${gestopt}` : ""}`]);
  process.exit(gestopt ? 1 : 0);
}

async function publiekeLijst(optie: string, url: string): Promise<unknown> {
  const pad = arg(optie);
  if (pad) return JSON.parse(readFileSync(pad, "utf8"));
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} ophalen faalde (${r.status}); geef --${optie} pad.json.`);
  return r.json();
}

function schrijfAfspeelUitvoer(map: string, runs: AfspeelRun[], zaad: string, verwachtPerVariant: number, kop: string[]): void {
  mkdirSync(join(map, "runs"), { recursive: true });
  // Op volgorde van set en herhaling, zodat maakBlindeParen de i-de uit naast de i-de aan van
  // DEZELFDE set en herhaling legt.
  const geordend = [...runs].sort((a, b) => a.kanaal.localeCompare(b.kanaal) || a.fixtureSet.localeCompare(b.fixtureSet) || a.herhaling - b.herhaling);
  for (const r of geordend) writeFileSync(join(map, "runs", `${r.kanaal}-${r.variant}-${r.herhaling}.md`), r.resultaat.output);
  writeFileSync(join(map, "resultaten.json"), JSON.stringify({ kop, verwachtPerVariant, runs: geordend }, null, 2));
  const paren = maakBlindeParen(geordend.map((r) => ({
    kanaal: r.kanaal, variant: r.variant, label: `${r.fixtureSet.slice(r.fixtureSet.lastIndexOf("-") + 1)} h${r.herhaling}`, stap3: r.resultaat.output,
  })), zaad);
  mkdirSync(join(map, "blind"), { recursive: true });
  for (const p of paren) writeFileSync(join(map, "blind", p.bestand), p.tekst);
  // De sleutel NAAST de blinde map; resultaten.json en de map runs/ noemen de variant, lees die pas na de oordelen.
  writeFileSync(join(map, "sleutel-blind.json"), JSON.stringify(Object.fromEntries(paren.map((p) => [p.bestand, p.sleutel])), null, 2));
  const leeg: Record<string, { beter: null; ontbrekendInA: null; ontbrekendInB: null }> = {};
  for (const p of paren) leeg[p.bestand] = { beter: null, ontbrekendInA: null, ontbrekendInB: null };
  if (!existsSync(join(map, "oordelen.json"))) writeFileSync(join(map, "oordelen.json"), JSON.stringify(leeg, null, 2));
  const rapport = afspeelRapport(geordend, beslisAfspelen(geordend, null, null, verwachtPerVariant), kop);
  writeFileSync(join(map, "rapport.md"), rapport);
  console.log(`Uitvoer in ${map}: blind/ (${paren.length} paren), oordelen.json (invullen), sleutel-blind.json, rapport.md (zonder oordelen: NIET VOLLEDIG GEMETEN).`);
}

function beslisModus(): void {
  const map = arg("beslis") ?? stop("--beslis <map>");
  const { kop, runs, verwachtPerVariant } = JSON.parse(readFileSync(join(map, "resultaten.json"), "utf8")) as { kop: string[]; runs: AfspeelRun[]; verwachtPerVariant: number };
  const sleutel = JSON.parse(readFileSync(join(map, "sleutel-blind.json"), "utf8")) as Record<string, { A: string; B: string }>;
  const ruw = existsSync(join(map, "oordelen.json")) ? JSON.parse(readFileSync(join(map, "oordelen.json"), "utf8")) as Record<string, Partial<BlindOordeel> | null> : {};
  // Alleen volledig ingevulde oordelen tellen; een half oordeel is geen oordeel.
  const oordelen: Record<string, BlindOordeel> = {};
  for (const [bestand, o] of Object.entries(ruw)) {
    if (o && (o.beter === "A" || o.beter === "B" || o.beter === "gelijk") && Number.isInteger(o.ontbrekendInA) && Number.isInteger(o.ontbrekendInB)) oordelen[bestand] = o as BlindOordeel;
  }
  const beslissingen = beslisAfspelen(runs, sleutel, oordelen, verwachtPerVariant);
  const rapport = afspeelRapport(runs, beslissingen, kop);
  writeFileSync(join(map, "rapport.md"), rapport);
  console.log(rapport);
  process.exit(beslissingen.every((b) => b.uitslag === "GESLAAGD") ? 0 : beslissingen.some((b) => b.uitslag === "NIET GESLAAGD") ? 1 : 3);
}

const modus = heeft("afspelen") ? afspelenModus : heeft("beslis") ? async () => beslisModus() : heeft("herbouw") ? herbouw : heeft("maak-testfixture") ? maakTestfixture : heeft("bewaar") ? bewaar : heeft("blind") ? async () => blind() : heeft("samenvatting") ? async () => samenvatting() : null;
if (!modus) stop("Geef --afspelen, --beslis <map>, --herbouw, --bewaar <map>, --blind <map> of --samenvatting <map>. Zie de kop van dit script.");
else modus().catch((e) => { console.error(e); process.exit(1); });
