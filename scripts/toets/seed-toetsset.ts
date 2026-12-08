// ============================================================================
// TOETSSET GOOGLE-WEEKANALYSE — de veertien gesimuleerde accounts in de database zetten
// ----------------------------------------------------------------------------
// De data en de ontworpen signalen staan in lib/eval/toetsset-google-week-data.ts, de verwachte
// uitkomst per case in docs/toetsset-google-week.md, de scorer in lib/eval/toetsset-google-week.ts.
// Dit script schrijft alleen.
//
// WAT HET AANRAAKT, EN NIETS ANDERS
//   - het bureau met slug "toetsset" (naam "Toetsset", licentie growth): aangemaakt als het er niet is;
//   - client_id toets-01 t/m toets-14: accounts-rij (source "toets", sops_enabled false, geen
//     external_id, dus de nachtelijke sync slaat hem over), en hun rijen in de tabellen van PLAN_TABELLEN;
//   - met --wis-analyses ook hun eerdere analyse-uitvoer (ANALYSE_TABELLEN), zodat een nieuwe run niet
//     de open punten en het geheugen van de vorige meeleest.
// Het weigert alles wat niet precies toets-NN is, een bureau met die slug maar een andere naam, en een
// toets-id dat al bij een ander bureau hangt; die controles lopen voordat er iets geschreven wordt.
// De toets-accounts horen niet in de lijsten van echte bureaus: de klantenlijst laat toets-* en source
// "toets" voor iedereen weg (magKlantInLijst in lib/tenancy/klanten.ts). app_settings.api_clients raakt
// dit script niet; dat blob wordt in de app ook niet meer gelezen.
//
// IDEMPOTENT: per toets-id eerst wissen, dan schrijven, dan de projectie naar fact_core opnieuw
// opbouwen (eerst de oude weg, zoals de demo-seed: lib/demo/projectie-opruimen.ts).
//
// KLOKRELATIEF: de data loopt tot en met gisteren. Seed op de dag dat je de analyses draait; een run
// een dag later ziet een dag zonder data. TOETS_VANDAAG=JJJJ-MM-DD zet de ankerdag vast.
//
// ALLEEN OP MAANDAG. De weekroute vergelijkt de laatste VOLLE week met de week ervoor. Op maandag is
// dat de week tot en met gisteren, en vallen de onvolledige laatste dagen van toets-08 en de
// nul-meting van toets-09 er helemaal in; op vrijdag valt de vertraging van toets-08 in de lopende
// week, die de route niet vergelijkt, en is er voor de route niets te zien. De seed weigert daarom
// een ander anker dan een maandag.
//
// EERST DE CONTROLE. Schrijven en de droogloop draaien eerst dezelfde signaalcontrole als --check, en
// weigeren als een case zijn ontworpen signaal op dit anker niet heeft: anders beschrijft het
// document een andere case dan er in de database staat, en merkt niemand dat. Er is geen vlag om
// dat te omzeilen; een case die faalt, repareer je in de data.
//
// ELKE MAANDAG VAN TWEE JAAR. De data hangt af van het anker (seizoen, weekdag van de wijzigingen), en een
// case kan op een enkele maandag zijn signaal missen: eerder faalde --check ongemerkt op ~10% van de
// seeddagen. --check --alle-maandagen draait de signaalcontrole van --check op alle 104 maandagen van
// ALLE_MAANDAGEN (2026 en 2027, elk seizoen twee keer); scripts/gates.sh (doel toetsset, ook in "code") en de CI
// draaien hem. De gewone test draait alleen MAANDAGEN_STEEKPROEF: de volle 104 kostten daar ~30 s van de
// 120 s die run-tests.mjs per bestand toestaat.
//
// Draaien:
//   tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --check             # geen database
//   tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --check --alle-maandagen   # 104 ankers, geen database
//   tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts --droog             # leest alleen
//   tsx --tsconfig ./tsconfig.json scripts/toets/seed-toetsset.ts [--wis-analyses] [--alleen toets-03,toets-09]
// Schrijven vraagt SUPABASE_URL (of NEXT_PUBLIC_SUPABASE_URL) en SUPABASE_SERVICE_ROLE_KEY.
// ============================================================================

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { fysiekeTabel } from "../../lib/data-access/feitentabellen";
import { wisDemoProjectie, isToetsKlantId } from "../../lib/demo/projectie-opruimen";
import { addDays, today } from "../../lib/reporting-date";
import {
  TOETS_BUREAU, TOETS_CASES, TOETS_KLANT_RE, controleerCase, genereerCase, isMaandag, type CaseData, type ToetsCaseDefinitie,
} from "../../lib/eval/toetsset-google-week-data";

type Rij = Record<string, unknown>;

/** De tabellen die de seed per toets-id wist en vult, in deze volgorde. */
export const PLAN_TABELLEN = [
  "ads_campaign_monthly", "ads_account_monthly", "ads_account_weekly", "ads_account_daily", "ads_campaign_daily",
  "ads_campaign_metadata", "ads_campaign_impression_share", "ads_search_terms_wasteful", "ads_change_history",
  "client_settings", "client_sync_status",
] as const;

/** Bestaan pas sinds migratie 111; ontbreken ze, dan slaat de seed ze over met een melding. */
const OPTIONEEL = new Set(["ads_account_daily", "ads_campaign_daily"]);

/** Wat een eerdere analyse achterlaat en een volgende run meeleest (open punten, geheugen, taken). */
export const ANALYSE_TABELLEN = [
  "sop_hypothesis_tracking", "sop_tasks", "sop_recommendations", "sop_insights", "agency_memory_events",
  "sprint_hypotheses", "sop_analysis_output",
] as const;

export interface Schrijfplan {
  anker: string;
  cases: Array<{ def: ToetsCaseDefinitie; data: CaseData; tabellen: Array<{ tabel: string; fysiek: string; rijen: Rij[] }> }>;
}

export function bouwSchrijfplan(anker: string, alleen?: string[]): Schrijfplan {
  const cases = TOETS_CASES.filter((c) => !alleen || alleen.includes(c.id)).map((def) => {
    const data = genereerCase(def, anker);
    const rijen: Record<(typeof PLAN_TABELLEN)[number], Rij[]> = {
      ads_campaign_monthly: data.campagneMaanden,
      ads_account_monthly: data.accountMaanden,
      ads_account_weekly: data.accountWeken,
      ads_account_daily: data.accountDagen,
      ads_campaign_daily: data.campagneDagen,
      ads_campaign_metadata: data.metadata,
      ads_campaign_impression_share: data.impressieaandeel,
      ads_search_terms_wasteful: data.zoektermen,
      ads_change_history: data.wijzigingen,
      client_settings: [data.instellingen],
      client_sync_status: [{
        client_id: def.id, last_sync_at: `${anker}T05:10:00+01:00`, last_sync_status: "toets",
        last_successful_sync_at: `${anker}T05:10:00+01:00`, datasets_available: 9, datasets_total: 9, freshness_status: "fresh",
      }],
    };
    return { def, data, tabellen: PLAN_TABELLEN.map((t) => ({ tabel: t, fysiek: fysiekeTabel(t), rijen: rijen[t] })) };
  });
  return { anker, cases };
}

/**
 * De grens, voordat er iets naar de database gaat: elk toets-id precies toets-NN, elke rij op zijn
 * eigen toets-id, alleen tabellen uit het plan. Gooit bij de eerste overtreding.
 */
export function controleerSchrijfplan(plan: Schrijfplan): void {
  const toegestaan = new Set<string>(PLAN_TABELLEN.map((t) => fysiekeTabel(t)));
  for (const c of plan.cases) {
    if (!TOETS_KLANT_RE.test(c.def.id) || !isToetsKlantId(c.def.id)) throw new Error(`Weigert ${c.def.id}: alleen toets-NN.`);
    for (const t of c.tabellen) {
      if (!toegestaan.has(t.fysiek)) throw new Error(`Weigert tabel ${t.fysiek}: niet in het plan.`);
      const vreemd = t.rijen.find((r) => r.client_id !== c.def.id);
      if (vreemd) throw new Error(`Weigert: een rij in ${t.tabel} voor ${String(vreemd.client_id)} in de case ${c.def.id}.`);
    }
  }
}

/** Wat er mis is met dit plan voordat er iets geschreven mag worden: het anker en de signalen. */
export function signaalFouten(plan: Schrijfplan): string[] {
  const fouten: string[] = [];
  if (!isMaandag(plan.anker)) fouten.push(`anker ${plan.anker} is geen maandag; seed en draai de analyses op een maandag`);
  for (const c of plan.cases) {
    for (const s of controleerCase(c.def, c.data)) if (!s.ok) fouten.push(`${c.def.id} ${s.naam}: ${s.detail}`);
  }
  return fouten;
}

/** Elke maandag van 2026 en 2027 (104 ankers): de volle controle van --check --alle-maandagen. */
export const ALLE_MAANDAGEN: readonly string[] = Array.from({ length: 104 }, (_, i) => addDays("2026-01-05", 7 * i));

/**
 * De steekproef van de gewone test: 20 van de 104 maandagen, over twee jaar gespreid (elk kwartaal), met elke
 * maandag waarop de eerste versie van de data zijn signaal miste (toets-02 op 5 en 12 oktober, 16 en 23 november
 * 2026 en 27 september 2027; toets-10 op 19 januari, 2 februari, 29 juni, 21 september en 23 november 2026, 18
 * januari, 8 en 22 maart 2027), de eerste en laatste maandag, en 7 december 2026 (het anker van de test).
 */
export const MAANDAGEN_STEEKPROEF: readonly string[] = [
  "2026-01-05", "2026-01-19", "2026-02-02", "2026-04-06", "2026-06-29", "2026-08-03", "2026-09-21", "2026-10-05",
  "2026-10-12", "2026-11-16", "2026-11-23", "2026-12-07", "2027-01-18", "2027-03-08", "2027-03-22", "2027-05-31",
  "2027-07-12", "2027-09-27", "2027-11-08", "2027-12-27",
];

/** De signaalcontrole van --check op een reeks ankers: per mislukte controle "anker case naam: detail". */
export function signaalFoutenOpAnkers(ankers: readonly string[], alleen?: string[]): string[] {
  const fouten: string[] = [];
  for (const a of ankers) {
    for (const c of TOETS_CASES.filter((x) => !alleen || alleen.includes(x.id))) {
      for (const s of controleerCase(c, genereerCase(c, a))) if (!s.ok) fouten.push(`${a} ${c.id} ${s.naam}: ${s.detail}`);
    }
  }
  return fouten;
}

/** --check --alle-maandagen: de signaalcontrole op alle 104 maandagen. */
function checkAlleMaandagen(alleen?: string[]): number {
  const fouten = signaalFoutenOpAnkers(ALLE_MAANDAGEN, alleen);
  const aantal = alleen ? alleen.length : TOETS_CASES.length;
  for (const f of fouten.slice(0, 40)) console.log(`FOUT  ${f}`);
  if (fouten.length > 40) console.log(`... en nog ${fouten.length - 40}`);
  console.log(fouten.length === 0
    ? `Alle ${aantal} cases hebben hun ontworpen signaal op alle ${ALLE_MAANDAGEN.length} maandagen (${ALLE_MAANDAGEN[0]} t/m ${ALLE_MAANDAGEN.at(-1)}).`
    : `\n${fouten.length} controle(s) mislukt op ${new Set(fouten.map((f) => f.slice(0, 10))).size} van de ${ALLE_MAANDAGEN.length} maandagen.`);
  return fouten.length;
}

/** De grens en de signaalcontrole samen; gooit bij de eerste fout. Draait voor elke schrijfactie. */
export function controleerVoorSchrijven(plan: Schrijfplan): void {
  controleerSchrijfplan(plan);
  const fouten = signaalFouten(plan);
  if (fouten.length > 0) throw new Error(`Weigert te schrijven: ${fouten.length} controle(s) mislukt.\n  ${fouten.join("\n  ")}`);
}

function argWaarde(naam: string): string | undefined {
  const i = process.argv.indexOf(`--${naam}`);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[i + 1] : undefined;
}

function ankerUitOmgeving(): string {
  const vast = process.env.TOETS_VANDAAG;
  if (vast !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(vast)) {
    console.error(`TOETS_VANDAAG moet JJJJ-MM-DD zijn, niet "${vast}".`);
    process.exit(2);
  }
  return vast ?? argWaarde("anker") ?? today();
}

function alleenUitArg(): string[] | undefined {
  const a = argWaarde("alleen");
  if (!a) return undefined;
  const ids = a.split(",").map((x) => x.trim());
  const onbekend = ids.filter((id) => !TOETS_CASES.some((c) => c.id === id));
  if (onbekend.length > 0) { console.error(`--alleen kent ${onbekend.join(", ")} niet.`); process.exit(2); }
  return ids;
}

// ── --check: geen database ───────────────────────────────────────────────────

function check(plan: Schrijfplan): number {
  let fouten = 0;
  console.log(`Toetsset op anker ${plan.anker} (data t/m ${plan.cases[0]?.data.laatsteDag}):\n`);
  for (const c of plan.cases) {
    const uitslag = controleerCase(c.def, c.data);
    const mis = uitslag.filter((s) => !s.ok);
    fouten += mis.length;
    console.log(`${mis.length === 0 ? "OK  " : "FOUT"}  ${c.def.id}  ${c.def.titel}`);
    for (const s of uitslag) if (!s.ok || process.argv.includes("--uitgebreid")) console.log(`        ${s.ok ? "ok  " : "FOUT"} ${s.naam}: ${s.detail}`);
  }
  try { controleerSchrijfplan(plan); } catch (e) { fouten += 1; console.log(`FOUT  schrijfplan: ${e instanceof Error ? e.message : String(e)}`); }
  if (!isMaandag(plan.anker)) { fouten += 1; console.log(`FOUT  anker ${plan.anker} is geen maandag: de seed weigert dit anker.`); }
  console.log(fouten === 0
    ? `\nAlle ${plan.cases.length} cases hebben hun ontworpen signaal in de data.`
    : `\n${fouten} controle(s) mislukt.`);
  return fouten;
}

// ── De database ──────────────────────────────────────────────────────────────

function db(): SupabaseClient {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Zet SUPABASE_URL (of NEXT_PUBLIC_SUPABASE_URL) en SUPABASE_SERVICE_ROLE_KEY in de omgeving.");
    process.exit(2);
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Leest alleen: bestaat het bureau, en hangt er geen toets-id bij een ander bureau? */
async function grensUitDatabase(sb: SupabaseClient, ids: string[]): Promise<{ bureauId: string | null }> {
  const { data: bureau, error } = await sb.from("agencies").select("id, name, licentie").eq("slug", TOETS_BUREAU.slug).maybeSingle();
  if (error) throw new Error(`agencies lezen: ${error.message}`);
  if (bureau && bureau.name !== TOETS_BUREAU.naam) {
    throw new Error(`Er bestaat al een bureau met slug "${TOETS_BUREAU.slug}" maar met de naam "${bureau.name}". Dat is niet de toetsset; de seed raakt het niet aan.`);
  }
  const { data: accounts, error: accErr } = await sb.from("accounts").select("client_id, agency_id").in("client_id", ids);
  if (accErr) throw new Error(`accounts lezen: ${accErr.message}`);
  const vreemd = (accounts ?? []).filter((a) => !bureau || a.agency_id !== bureau.id);
  if (vreemd.length > 0) {
    throw new Error(`Deze toets-id's hangen al bij een ander bureau: ${vreemd.map((a) => a.client_id).join(", ")}. De seed weigert ze over te nemen.`);
  }
  return { bureauId: (bureau?.id as string | undefined) ?? null };
}

async function droog(plan: Schrijfplan): Promise<void> {
  console.log(`DROOGLOOP op anker ${plan.anker}: er wordt niets geschreven.\n`);
  for (const c of plan.cases) {
    console.log(`${c.def.id}  ${c.def.naam}`);
    for (const t of c.tabellen) console.log(`   ${t.fysiek.padEnd(32)} wissen waar client_id = '${c.def.id}', dan ${t.rijen.length} rijen`);
  }
  controleerVoorSchrijven(plan);
  console.log("\nSchrijfplan: elke rij op zijn eigen toets-id, alleen tabellen uit het plan; elke case heeft zijn signaal.");
  if ((process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) && process.env.SUPABASE_SERVICE_ROLE_KEY) {
    const grens = await grensUitDatabase(db(), plan.cases.map((c) => c.def.id));
    console.log(grens.bureauId
      ? `Bureau "${TOETS_BUREAU.naam}" bestaat (${grens.bureauId}); geen toets-id bij een ander bureau.`
      : `Bureau "${TOETS_BUREAU.naam}" bestaat nog niet en zou aangemaakt worden (licentie ${TOETS_BUREAU.licentie}).`);
  } else {
    console.log("Geen database-sleutels: de bureau- en accountcontrole is niet gedraaid.");
  }
}

async function schrijf(plan: Schrijfplan, wisAnalyses: boolean): Promise<void> {
  controleerVoorSchrijven(plan);
  const sb = db();
  const ids = plan.cases.map((c) => c.def.id);
  let { bureauId } = await grensUitDatabase(sb, ids);
  if (!bureauId) {
    const { data, error } = await sb.from("agencies").insert({ slug: TOETS_BUREAU.slug, name: TOETS_BUREAU.naam, licentie: TOETS_BUREAU.licentie }).select("id").single();
    if (error || !data) throw new Error(`bureau aanmaken: ${error?.message ?? "onbekend"}`);
    bureauId = data.id as string;
    console.log(`✓ bureau "${TOETS_BUREAU.naam}" aangemaakt (licentie ${TOETS_BUREAU.licentie})`);
  }

  for (const c of plan.cases) {
    const id = c.def.id;
    // accounts eerst: refresh_fact_from_legacy() vindt account_id en agency_id via deze rij.
    const { error: accErr } = await sb.from("accounts").upsert(
      { agency_id: bureauId, client_id: id, name: c.def.naam, source: "toets", sops_enabled: false },
      { onConflict: "client_id" },
    );
    if (accErr) throw new Error(`${id}: accounts-rij: ${accErr.message}`);

    for (const t of c.tabellen) {
      const { error: delErr } = await sb.from(t.fysiek).delete().eq("client_id", id);
      if (delErr && OPTIONEEL.has(t.tabel)) { console.warn(`  ⚠ ${id}: ${t.tabel} overgeslagen (${delErr.message})`); continue; }
      if (delErr) throw new Error(`${id}: ${t.fysiek} wissen: ${delErr.message}`);
      for (let i = 0; i < t.rijen.length; i += 500) {
        const { error } = await sb.from(t.fysiek).insert(t.rijen.slice(i, i + 500));
        if (error) throw new Error(`${id}: ${t.fysiek} schrijven: ${error.message}`);
      }
    }
    if (wisAnalyses) {
      for (const t of ANALYSE_TABELLEN) {
        const { error } = await sb.from(t).delete().eq("client_id", id);
        if (error) throw new Error(`${id}: ${t} wissen: ${error.message}`);
      }
    }
    await wisDemoProjectie(sb, id);
    const { error: rpcErr } = await sb.rpc("refresh_fact_from_legacy", { p_client_id: id });
    if (rpcErr) throw new Error(`${id}: refresh_fact_from_legacy: ${rpcErr.message}`);
    console.log(`✓ ${id}: ${c.tabellen.map((t) => `${t.tabel} ${t.rijen.length}`).join(", ")}${wisAnalyses ? "; eerdere analyses gewist" : ""}`);
  }
  console.log(`\nKlaar. Data t/m ${plan.cases[0]?.data.laatsteDag}; draai de weekanalyses vandaag (${plan.anker}).`);
}

// Alleen als script: de test importeert bouwSchrijfplan en controleerSchrijfplan, en een import mag
// nooit iets schrijven.
const isMain = typeof process.argv[1] === "string" && /seed-toetsset\.(ts|js)$/.test(process.argv[1]);
if (isMain) {
  if (process.argv.includes("--check") && process.argv.includes("--alle-maandagen")) {
    process.exit(checkAlleMaandagen(alleenUitArg()) > 0 ? 1 : 0);
  }
  const plan = bouwSchrijfplan(ankerUitOmgeving(), alleenUitArg());
  if (process.argv.includes("--check")) {
    process.exit(check(plan) > 0 ? 1 : 0);
  } else if (process.argv.includes("--droog")) {
    droog(plan).catch((e) => { console.error(`✗ ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
  } else {
    schrijf(plan, process.argv.includes("--wis-analyses")).catch((e) => { console.error(`✗ ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
  }
}
