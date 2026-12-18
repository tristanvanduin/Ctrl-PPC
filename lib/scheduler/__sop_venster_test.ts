// Test: het analysevenster per accounttijdzone (lib/scheduler/sop-venster.ts) en hoe de cron /api/cron/trigger-sops het
// gebruikt. Besluit eigenaar 11 december 2026: de nachtsync per account 01:00-03:00 lokaal, daarna de analyses, "zodat die
// al klaar staan voor de dag begint".
// Draaien: tsx --tsconfig ./tsconfig.json lib/scheduler/__sop_venster_test.ts
//
//   V1-V2  puur: het Google-venster op de lokale klok (03:00-07:00), de wacht op een VOLLEDIG geslaagde nachtsync van die
//          nacht (twee deels geslaagde runs: nachtsync_onvolledig)
//   V3     Meta, LinkedIn en Microsoft: een eigen venster na de kanaalronde (11:00-15:00 UTC) en een geslaagde kanaalrun
//          met een UTC-startdatum na de laatste dag die de cadans nodig heeft; de lezer van de kanaalstand
//   V4     elk uur een invocatie: per tijdzone vier in het venster (Amsterdam, Los Angeles, Tokio, India, UTC-12, UTC+14,
//          Lord Howe, Havana), ook op de zomertijdwissels; Helsinki (wissel om 03:00) drie of vijf; de nachtsync van
//          lib/sync/nacht-tijdzone.ts ervoor (uur voor uur samen afgespeeld); de maandanalyse ten oosten van ~UTC+4 een
//          dag later due (de datum blijft Amsterdam)
//   V5     het schema, de maxDuration en het tijdbudget: geen overlap, de laatste analyse klaar vóór 07:00, de kanaalronde
//          klaar vóór het kanaalvenster
//   V6     de route, AGENTS.md en vercel.json: de route beslist per kanaal, het voorstel is elk uur, de cron staat UIT
//
// Op de code van vóór deze bouw faalt elke groep: lib/scheduler/sop-venster.ts bestond niet (de import faalt), de route
// startte elke due klant op elk tijdstip, en het voorstel was "45 8-11 * * *".

import { readFileSync } from "node:fs";
import {
  analyseVensterBesluit, kanaalVensterBesluit, ANALYSE_VAN_UUR, ANALYSE_TOT_UUR, ANALYSE_CRON_SCHEMA,
  KANAAL_ANALYSE_VAN_UUR_UTC, KANAAL_ANALYSE_TOT_UUR_UTC,
} from "./sop-venster";
import { isSopDue } from "./sop-cadence";
import { laatsteGeslaagdUitRijen, leesKanaalStand } from "../sync/kanaal-stand-lezen";
import { maakTijdbudget, magAnalyseStarten, ANALYSE_MAX_DUUR_S, NA_ANALYSE_MARGE_S, EINDMARGE_S } from "./sop-tijdbudget";
import { lokaal, nachtBesluit, nachtStandUitRuns, NACHT_TOT_UUR, KANAAL_UUR_UTC, type NachtKlantStand } from "../sync/nacht-tijdzone";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const U = Date.UTC;
const iso = (ms: number) => new Date(ms).toISOString();
const st = (tijdzone: string | null, laatsteGedraaid: string | null, laatstePoging: string | null = laatsteGedraaid): NachtKlantStand =>
  ({ tijdzone, laatsteGedraaid, laatstePoging });
const besluit = (nu: number, s: NachtKlantStand | null) => analyseVensterBesluit(nu, s);
const reden = (b: ReturnType<typeof analyseVensterBesluit>) => (b.mag ? "mag" : b.reden);

// ── V1: het venster op de klok ───────────────────────────────────────────────
{
  // Amsterdam (CET, +1), maandag 14 december 2026; de nachtsync slaagde om 01:07 lokaal (00:07 UTC).
  const sync = st("Europe/Amsterdam", iso(U(2026, 11, 14, 0, 7)));
  check("V1 het venster sluit aan op de nachtsync: ANALYSE_VAN_UUR is NACHT_TOT_UUR (03:00)", ANALYSE_VAN_UUR === NACHT_TOT_UUR && ANALYSE_VAN_UUR === 3 && ANALYSE_TOT_UUR === 7);
  check("V1 02:45 lokaal: nog niet (buiten het venster, de sync heeft zijn tweede kans nog)", reden(besluit(U(2026, 11, 14, 1, 45), sync)) === "buiten_venster");
  check("V1 03:45 lokaal na de sync van 01:07: mag", reden(besluit(U(2026, 11, 14, 2, 45), sync)) === "mag");
  check("V1 06:45 lokaal: mag (de laatste invocatie van de nacht)", reden(besluit(U(2026, 11, 14, 5, 45), sync)) === "mag");
  check("V1 07:45 lokaal: niet meer (de werkdag begint)", reden(besluit(U(2026, 11, 14, 6, 45), sync)) === "buiten_venster");
  check("V1 overdag (14:45 lokaal): niet", reden(besluit(U(2026, 11, 14, 13, 45), sync)) === "buiten_venster");
  const b = besluit(U(2026, 11, 14, 2, 45), sync);
  check("V1 het besluit noemt tijdzone en lokaal uur (voor het overzicht van de cron)", b.tijdzone === "Europe/Amsterdam" && b.lokaalUur === 3, JSON.stringify(b));
  check("V1 zonder bekende tijdzone: Europe/Amsterdam", besluit(U(2026, 11, 14, 2, 45), st(null, iso(U(2026, 11, 14, 0, 7)))).tijdzone === "Europe/Amsterdam");
}

// ── V2: pas na de nachtsync van die nacht ────────────────────────────────────
{
  const nu = U(2026, 11, 14, 2, 45); // 03:45 Amsterdam
  const gisteren = iso(U(2026, 11, 13, 0, 7));
  check("V2 alleen een sync van gisteren: wacht op de nachtsync", reden(besluit(nu, st("Europe/Amsterdam", gisteren))) === "wacht_op_nachtsync");
  check("V2 een mislukte poging vannacht (laatste geslaagde gisteren): wacht", reden(besluit(nu, st("Europe/Amsterdam", gisteren, iso(U(2026, 11, 14, 1, 7))))) === "wacht_op_nachtsync");
  check("V2 nooit gesynct: wacht", reden(besluit(nu, st("Europe/Amsterdam", null, null))) === "wacht_op_nachtsync" && reden(besluit(nu, null)) === "wacht_op_nachtsync");
  const run = (t: number, status: string) => ({ client_id: "k", started_at: iso(t), status, dataset_results: [] });
  const eenPartial = nachtStandUitRuns([run(U(2026, 11, 13, 0, 7), "success"), run(U(2026, 11, 14, 0, 7), "partial")]).get("k")!;
  check("V2 één deels geslaagde run om 01:07: geen start (nachtsync_onvolledig; de sync krijgt om 02:07 zijn tweede kans)",
    reden(besluit(nu, eenPartial)) === "nachtsync_onvolledig" && nachtBesluit(U(2026, 11, 14, 1, 7), eenPartial).mee);
  const tweePartial = nachtStandUitRuns([run(U(2026, 11, 13, 0, 7), "success"), run(U(2026, 11, 14, 0, 7), "partial"), run(U(2026, 11, 14, 1, 7), "partial")]).get("k")!;
  check("V2 twee deels geslaagde runs: de nachtsync stopt (al_gedraaid), maar de analyse wacht: nachtsync_onvolledig",
    nachtBesluit(nu, tweePartial).reden === "al_gedraaid" && reden(besluit(nu, tweePartial)) === "nachtsync_onvolledig");
  // Het tegenvoorbeeld van de review: 01:07 failed, 02:07 partial (de dagopslag van campagnes kreeg een 503).
  const failedPartial = nachtStandUitRuns([run(U(2026, 11, 13, 0, 7), "success"), run(U(2026, 11, 14, 0, 7), "failed"), run(U(2026, 11, 14, 1, 7), "partial")]).get("k")!;
  check("V2 01:07 failed, 02:07 partial: om 03:45 geen analyse (nachtsync_onvolledig)", reden(besluit(nu, failedPartial)) === "nachtsync_onvolledig");
  check("V2 ... en ook niet in de rest van het venster (06:45)", reden(besluit(U(2026, 11, 14, 5, 45), failedPartial)) === "nachtsync_onvolledig");
  const partialDanSucces = nachtStandUitRuns([run(U(2026, 11, 14, 0, 7), "partial"), run(U(2026, 11, 14, 1, 7), "success")]).get("k")!;
  check("V2 01:07 partial, 02:07 geslaagd: mag", reden(besluit(nu, partialDanSucces)) === "mag");
  const volgendeNacht = nachtStandUitRuns([run(U(2026, 11, 14, 0, 7), "partial"), run(U(2026, 11, 14, 1, 7), "partial"), run(U(2026, 11, 15, 0, 7), "success")]).get("k")!;
  check("V2 na twee partials de volgende nacht een geslaagde run: dan mag de analyse", reden(besluit(U(2026, 11, 15, 2, 45), volgendeNacht)) === "mag");
  check("V2 een sync die NA nu startte telt niet", reden(besluit(nu, st("Europe/Amsterdam", iso(U(2026, 11, 14, 3, 7))))) === "wacht_op_nachtsync");
}

// ── V3: Meta, LinkedIn en Microsoft: na de kanaalronde ───────────────────────
{
  check("V3 het kanaalvenster begint na de kanaalronde: [11, 15) UTC", KANAAL_ANALYSE_VAN_UUR_UTC === KANAAL_UUR_UTC + 1 && KANAAL_ANALYSE_TOT_UUR_UTC === 15);
  // Het tegenvoorbeeld van de review: een klant met alleen Meta, maandag 14 december 2026; de kanaalronde liep zondag
  // 13 december om 10:07 UTC.
  const zondag = iso(U(2026, 11, 13, 10, 7));
  const maandag = iso(U(2026, 11, 14, 10, 7));
  const kreden = (b: ReturnType<typeof kanaalVensterBesluit>) => (b.mag ? "mag" : b.reden);
  check("V3 03:45 Amsterdam (02:45 UTC), laatste kanaalrun gisteren 10:07 UTC: geen start (weekly)", kreden(kanaalVensterBesluit(U(2026, 11, 14, 2, 45), zondag, "weekly")) === "buiten_venster");
  check("V3 ... ook niet als het venster zou kloppen: 11:45 UTC met alleen de run van zondag wacht op de kanaalsync (zondag is niet vol)",
    kreden(kanaalVensterBesluit(U(2026, 11, 14, 11, 45), zondag, "weekly")) === "wacht_op_kanaalsync");
  check("V3 11:45 UTC na de kanaalronde van maandag 10:07: mag", kreden(kanaalVensterBesluit(U(2026, 11, 14, 11, 45), maandag, "weekly")) === "mag");
  check("V3 14:45 UTC mag, 15:45 niet meer, 10:45 nog niet", kreden(kanaalVensterBesluit(U(2026, 11, 14, 14, 45), maandag, "weekly")) === "mag"
    && kreden(kanaalVensterBesluit(U(2026, 11, 14, 15, 45), maandag, "weekly")) === "buiten_venster"
    && kreden(kanaalVensterBesluit(U(2026, 11, 14, 10, 45), maandag, "weekly")) === "buiten_venster");
  check("V3 maandanalyse op 14 december: de run van zondag sluit november af (mag)", kreden(kanaalVensterBesluit(U(2026, 11, 14, 11, 45), zondag, "monthly")) === "mag");
  check("V3 maandanalyse op 1 december: alleen een run van 30 november wacht, die van 1 december mag",
    kreden(kanaalVensterBesluit(U(2026, 11, 1, 11, 45), iso(U(2026, 10, 30, 10, 7)), "monthly")) === "wacht_op_kanaalsync"
      && kreden(kanaalVensterBesluit(U(2026, 11, 1, 11, 45), iso(U(2026, 11, 1, 10, 7)), "monthly")) === "mag");
  check("V3 nooit geslaagd of een run die NA nu startte: wacht", kreden(kanaalVensterBesluit(U(2026, 11, 14, 11, 45), null, "weekly")) === "wacht_op_kanaalsync"
    && kreden(kanaalVensterBesluit(U(2026, 11, 14, 11, 45), iso(U(2026, 11, 14, 12, 7)), "weekly")) === "wacht_op_kanaalsync");
  check("V3 het besluit noemt UTC en het UTC-uur", (() => { const b = kanaalVensterBesluit(U(2026, 11, 14, 2, 45), zondag, "weekly"); return b.tijdzone === "UTC" && b.lokaalUur === 2; })());
  // Elk uur van een etmaal afgespeeld voor een Meta-klant met een geslaagde kanaalronde om 10:07 UTC: vier starts, allemaal
  // na de kanaalronde van die dag.
  const starts: number[] = [];
  for (let h = 0; h < 24; h++) {
    const cron = U(2026, 11, 14, h, 45);
    const laatste = cron > U(2026, 11, 14, 10, 7) ? maandag : zondag;
    if (kanaalVensterBesluit(cron, laatste, "weekly").mag) starts.push(h);
  }
  check("V3 een etmaal: vier starts (11:45-14:45 UTC), alle na de kanaalronde", starts.join() === "11,12,13,14", starts.join());

  // De lezer: alleen status completed telt, per kanaal de nieuwste.
  const stand = laatsteGeslaagdUitRijen("meta", [
    { client_id: "a", started_at: iso(U(2026, 11, 14, 10, 7)), status: "failed" },
    { client_id: "a", started_at: iso(U(2026, 11, 13, 10, 7)), status: "completed" },
    { client_id: "a", started_at: iso(U(2026, 11, 12, 10, 7)), status: "completed" },
    { client_id: "b", started_at: iso(U(2026, 11, 14, 10, 7)), status: "running" },
  ]);
  check("V3 lezer: een mislukte run telt niet, de nieuwste geslaagde wel; running niet", stand.get("a")?.meta === iso(U(2026, 11, 13, 10, 7)) && !stand.has("b"));
}

// De lezer tegen een nep-database: alleen SELECTs op de drie runs-tabellen, alleen completed, een fout is een fout.
async function lezerToets(): Promise<void> {
  const vragen: Array<{ tabel: string; filters: string[] }> = [];
  const nepDb = (faalOp: string | null) => ({
    from(tabel: string) {
      const v = { tabel, filters: [] as string[] };
      vragen.push(v);
      const keten: Record<string, unknown> = {};
      for (const m of ["select", "in", "eq", "gte", "order"]) keten[m] = (...args: unknown[]) => { v.filters.push(`${m}:${String(args[0])}=${String(args[1] ?? "")}`); return keten; };
      keten.limit = async () => tabel === faalOp
        ? { data: null, error: { message: "permission denied" } }
        : { data: tabel === "meta_sync_runs" ? [{ client_id: "a", started_at: iso(U(2026, 11, 14, 10, 7)), status: "completed" }] : [], error: null };
      return keten;
    },
  });
  const goed = await leesKanaalStand(nepDb(null) as never, ["a", "b"], U(2026, 11, 14, 11, 45));
  check("V3 lezer (nep-db): leest meta, linkedin en microsoft, filtert op completed, geeft de stand",
    goed.fout === null && goed.standen.get("a")?.meta === iso(U(2026, 11, 14, 10, 7))
      && ["meta_sync_runs", "linkedin_sync_runs", "microsoft_sync_runs"].every((t) => vragen.some((q) => q.tabel === t && q.filters.includes("eq:status=completed"))));
  const fout = await leesKanaalStand(nepDb("linkedin_sync_runs") as never, ["a"], U(2026, 11, 14, 11, 45));
  check("V3 lezer (nep-db): een leesfout geeft fout en een lege stand (de route start dan geen kanaalanalyse)", fout.fout !== null && fout.fout.includes("linkedin_sync_runs") && fout.standen.size === 0);
}

// ── V4: elk uur, per tijdzone, met de nachtsync ervoor ───────────────────────
// Speelt een etmaal (plus marge) uur voor uur af: op minuut 7 de nachtsync (nachtBesluit, elke run slaagt), op minuut 45
// de analysecron (analyseVensterBesluit). Telt per tijdzone de invocaties waarin een analyse mocht starten op de lokale
// datum `dag`.
function speelNacht(tz: string, dag: string): { analyses: number[]; syncs: number[] } {
  const [j, m, d] = dag.split("-").map(Number);
  const runs: Array<{ client_id: string; started_at: string; status: string; dataset_results: unknown[] }> = [
    { client_id: "k", started_at: iso(U(j, m - 1, d - 2, 12, 0)), status: "success", dataset_results: [] },
  ];
  const analyses: number[] = [];
  const syncs: number[] = [];
  for (let h = -36; h <= 36; h++) {
    const uur = U(j, m - 1, d, 0, 0) + h * 3_600_000;
    const syncMoment = uur + 7 * 60_000;
    // De runs in deze simulatie hebben geen maandlaag (dus geen tijdzone); de stand krijgt hem hier.
    if (nachtBesluit(syncMoment, { ...nachtStandUitRuns(runs).get("k")!, tijdzone: tz }).mee) {
      runs.push({ client_id: "k", started_at: iso(syncMoment), status: "success", dataset_results: [] });
      if (lokaal(syncMoment, tz).datum === dag) syncs.push(syncMoment);
    }
    const cron = uur + 45 * 60_000;
    const stand = { ...nachtStandUitRuns(runs).get("k")!, tijdzone: tz };
    if (analyseVensterBesluit(cron, stand).mag && lokaal(cron, tz).datum === dag) analyses.push(cron);
  }
  return { analyses, syncs };
}

{
  const gevallen: Array<[string, string, string]> = [
    ["Europe/Amsterdam", "2026-12-14", "winter"],
    ["Europe/Amsterdam", "2027-03-28", "vooruit (02:00 -> 03:00)"],
    ["Europe/Amsterdam", "2026-10-25", "terug (03:00 -> 02:00)"],
    ["America/Los_Angeles", "2026-12-14", "winter"],
    ["America/Los_Angeles", "2027-03-14", "vooruit"],
    ["America/Los_Angeles", "2026-11-01", "terug"],
    ["Asia/Tokyo", "2026-12-14", "geen zomertijd"],
    ["Asia/Kolkata", "2026-12-14", "+5:30"],
    ["Etc/GMT+12", "2026-12-14", "UTC-12"],
    ["Pacific/Kiritimati", "2026-12-14", "UTC+14"],
    ["Australia/Lord_Howe", "2026-10-04", "vooruit, een half uur (02:00 -> 02:30)"],
    ["Australia/Lord_Howe", "2027-04-04", "terug, een half uur (02:00 -> 01:30)"],
    ["America/Havana", "2027-03-14", "vooruit om middernacht"],
    ["America/Havana", "2026-11-01", "terug om middernacht"],
  ];
  for (const [tz, dag, soort] of gevallen) {
    const { analyses, syncs } = speelNacht(tz, dag);
    const uren = analyses.map((t) => lokaal(t, tz).uur);
    check(`V4 ${tz} ${dag} (${soort}): vier invocaties in het venster, 03:xx-06:xx lokaal, na precies één geslaagde nachtsync`,
      analyses.length === 4 && uren.join() === "3,4,5,6" && syncs.length === 1 && analyses.every((t) => t > syncs[0]),
      `${uren.join()} na ${syncs.map(iso).join()}`);
  }
  // Europe/Helsinki wisselt om 03:00 lokaal, IN het analysevenster (op de klok): vooruit bestaat 03:xx niet (drie
  // invocaties), terug komt 03:xx twee keer voor (vijf). De nachtsync (01:07, 02:07) ligt ervóór: één geslaagde run.
  const helsinki: Array<[string, string, string]> = [["2027-03-28", "vooruit 03:00 -> 04:00", "4,5,6"], ["2026-10-25", "terug 04:00 -> 03:00", "3,3,4,5,6"]];
  for (const [dag, soort, verwacht] of helsinki) {
    const { analyses, syncs } = speelNacht("Europe/Helsinki", dag);
    const uren = analyses.map((t) => lokaal(t, "Europe/Helsinki").uur);
    check(`V4 Europe/Helsinki ${dag} (${soort}): invocaties om ${verwacht} lokaal, na precies één geslaagde nachtsync`,
      uren.join() === verwacht && syncs.length === 1 && analyses.every((t) => t > syncs[0]), `${uren.join()} na ${syncs.map(iso).join()}`);
  }
  // De datum van de analyse blijft Amsterdam/UTC (kop van sop-venster.ts): in Kiritimati valt 1 januari 03:45 op
  // 31 december 13:45 UTC, dus is de maandanalyse (laatste run in december) daar pas op de lokale 2e due.
  const kiritimati1jan = U(2026, 11, 31, 13, 45);
  check("V4 Kiritimati: 1 januari 03:45 lokaal is 31 december UTC: de maandanalyse is nog niet due (een dag vertraging)",
    lokaal(kiritimati1jan, "Pacific/Kiritimati").datum === "2027-01-01" && !isSopDue("monthly", "2026-12-02", new Date(kiritimati1jan))
      && isSopDue("monthly", "2026-12-02", new Date(U(2027, 0, 1, 13, 45))));
  const kop = readFileSync("lib/scheduler/sop-venster.ts", "utf8");
  check("V4 de kop noemt die dag vertraging en waarom isSopDue niet lokaal is", /DE DATUM VAN DE ANALYSE BLIJFT AMSTERDAM[\s\S]{0,400}een dag later dan in Europa/.test(kop));
}

// ── V5: schema, maxDuration, tijdbudget ──────────────────────────────────────
const route = readFileSync("app/api/cron/trigger-sops/route.ts", "utf8");
const code = route.replace(/^\s*\/\/.*$/gm, "");
{
  const maxDuur = Number(/export const maxDuration = (\d+);/.exec(code)?.[1]);
  const minuut = Number(ANALYSE_CRON_SCHEMA.split(" ")[0]);
  check("V5 het schema: elk uur op minuut 45", ANALYSE_CRON_SCHEMA === "45 * * * *");
  check("V5 de route houdt maxDuration 800 (het maximum van Vercel Pro)", maxDuur === 800, String(maxDuur));
  check("V5 een invocatie duurt korter dan een uur: twee invocaties overlappen nooit", maxDuur < 3600);
  check("V5 de laatste invocatie in het venster (06:45) is klaar vóór 07:00, ook als hij zijn volle 800 s nodig heeft",
    minuut * 60 + maxDuur <= 3600, `${minuut * 60 + maxDuur}`);
  const t0 = U(2026, 11, 14, 5, 45);
  check("V5 het tijdbudget laat in elke invocatie een volledige analyse toe (600 + marge + eindmarge <= 800)",
    magAnalyseStarten(maakTijdbudget(maxDuur, t0), t0) && ANALYSE_MAX_DUUR_S + NA_ANALYSE_MARGE_S + EINDMARGE_S <= maxDuur);
  const syncCron = readFileSync("app/api/sync/cron/route.ts", "utf8");
  const syncMaxDuur = Number(/export const maxDuration = (\d+);/.exec(syncCron)?.[1]);
  check("V5 de kanaalronde (10:07 UTC, maxDuration van /api/sync/cron) is klaar vóór de eerste kanaalinvocatie (11:45)",
    KANAAL_UUR_UTC * 3600 + 7 * 60 + syncMaxDuur < KANAAL_ANALYSE_VAN_UUR_UTC * 3600 + minuut * 60, String(syncMaxDuur));
}

// ── V6: route, AGENTS.md, vercel.json ────────────────────────────────────────
{
  // Sinds 18 december 2026 staat de beoordeling in lib/scheduler/due-lezen.ts (de route en de analysewachtrij gebruiken
  // hem allebei; lib/scheduler/__wachtrij_terugval_test.ts legt hem tegen de oude lus). De route roept hem aan.
  const due = readFileSync("lib/scheduler/due-lezen.ts", "utf8");
  check("V6 de route beoordeelt via leesDue, met negeer_venster alleen met de hand",
    /await leesDue\(dueLezers\(supabase\), \{[\s\S]{0,200}negeerVenster/.test(code) && /searchParams\.get\("negeer_venster"\) === "true"/.test(code));
  check("V6 leesDue leest de nachtstand en de kanaalstand en beslist PER KANAAL",
    /const nacht = o\.negeerVenster \? null : await lezers\.nacht\(klanten, o\.nuMs\)/.test(due) && /const kanaalStand = o\.negeerVenster \? null : await lezers\.kanaalStand\(klanten, o\.nuMs\)/.test(due)
      && /for \(const channel of kanalen\) \{[\s\S]{0,1200}analyseVensterBesluit\(o\.nuMs, nacht\.standen\.get\(clientId\)\)/.test(due)
      && /kanaalVensterBesluit\(o\.nuMs, laatsteKanaalRun, cadence as SopCadence\)/.test(due)
      && !/heeftGoogle/.test(due));
  check("V6 Google volgt de nachtstand, de andere kanalen hun eigen kanaalrun (syncKanaal)",
    /const syncKanaal = channel === "google_ads" \? null : SOPCHANNEL_NAAR_SYNCKANAAL\[channel\];/.test(due)
      && /const f = syncKanaal \? kanaalStand\.fout : nacht\.fout;/.test(due));
  check("V6 een onleesbare stand start niets van dat kanaal (nachtstand_onleesbaar)",
    /if \(f\) \{[\s\S]{0,140}nachtstand_onleesbaar[\s\S]{0,80}continue;/.test(due));
  check("V6 beide vensters komen vóór het starten van een analyse (de route start alleen status due) en vóór dry_run",
    /if \(b\.status !== "due" \|\| !b\.channel \|\| !b\.cadence\) \{/.test(code) && code.indexOf('b.status !== "due"') < code.indexOf("if (dryRun) {")
      && code.indexOf("if (dryRun) {", code.indexOf('b.status !== "due"')) < code.indexOf("verwerkDueItem({"));
  const regel = '{ "path": "/api/cron/trigger-sops", "schedule": "45 * * * *" }';
  check("V6 het voorstel in de kop van de route en in AGENTS.md is elk uur (was 45 8-11)",
    route.includes(regel) && readFileSync("AGENTS.md", "utf8").includes(regel) && !readFileSync("AGENTS.md", "utf8").includes('"schedule": "45 8-11 * * *" }\n```'));
  const vercel = JSON.parse(readFileSync("vercel.json", "utf8")) as { crons: Array<{ path: string }> };
  check("V6 de analysecron staat NIET in vercel.json (besluit eigenaar: pas na betaling)", !vercel.crons.some((c) => c.path.includes("trigger-sops")));
}

lezerToets().then(() => {
  console.log(`\nsop-venster: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
