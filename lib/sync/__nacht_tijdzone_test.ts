// Test: de nachtsync per ACCOUNTtijdzone (taak 33, besluit eigenaar 11 december 2026; lib/sync/nacht-tijdzone.ts).
// Geen netwerk: de Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__nacht_tijdzone_test.ts
//
//   N1-N9   puur: wie doet mee in welke uurrun (venster 01:00-03:00 lokaal, tweede kans, vangnet, herpoging), de
//           overgang vanaf het vaste 08:15 UTC (Amsterdam, Los Angeles, Tokio), de zomertijdwissels (vier nachten uur
//           voor uur: precies één geslaagde run, twee kansen), een offset van een half uur, een ongeldige tijdzone
//   N10-N16 puur: de stand uit sync_runs, de bureautijdzone, de ontdekking, het budget per quotumdag, quotum op tot de
//           reset, Code Rood na de nachtsync, de einddatum in de tijdzone van het account
//   N17     syncClient tegen de nep-API: de maandvraag vraagt customer.time_zone, de run noteert hem op de rij van de
//           maandlaag, en de volgende run rekent "vandaag" in die tijdzone
//   N18     vercel.json, de cronroute en de live lezingen: elk uur, de planning per tijdzone, geen voorrangsvenster
//   N19-N25 review 11 december 2026: eerste syncs per quotumdag en als OPERATIES_PER_SYNC geteld, bestaande klanten
//           eerst; een deels geslaagde run krijgt de tweede kans; de inhaalregel na een gemist venster; het kanaaluur;
//           een dagquotumfout in een deels geslaagde run; het tijdbudget; vastgelopen cronruns
//
// Op de code van vóór deze bouw faalt elke groep: lib/sync/nacht-tijdzone.ts bestond niet (de import faalt),
// getDateRange13Months negeerde de tijdzone, de maandvraag vroeg customer.time_zone niet, vercel.json stond op
// "15 8 * * *" en een live lezing om 08:30 UTC werd geweigerd ("nachtsync"). Op het venster van 03:00-05:00 (vóór het
// besluit van de eigenaar van 11 december 2026 voor 01:00-03:00) falen N1-N9, N12, N20-N22: de runs om 01:07 en 02:07
// lokaal en de nachten van de zomertijdwissel.

import { readFileSync } from "node:fs";
import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepVerzoek } from "./__nep_api";
import {
  nachtBesluit, nachtsyncKeuze, nachtStandUitRuns, bureauTijdzone, ontdekkingKeuze, begrensOpQuotumdag, naNachtsync, geldigeTijdzone,
  kanaalUur, lokaal, sindsLokaleMiddernachtMs, STANDAARD_TIJDZONE, VANGNET_UUR, KANAAL_UUR_UTC, NACHT_VAN_UUR, NACHT_TOT_UUR, type NachtKlantStand,
} from "./nacht-tijdzone";
import { quotumOpDezeQuotumdag, quotumDagStart, liveLezingToegestaan, dagquotumInRuns, NACHTSYNC_OPERATIES_PER_QUOTUMDAG, NACHTSYNC_SCHEMA, ONTDEKKING_SCHEMA, QUOTUM_OP, LIVE_PLAFOND_PER_QUOTUMDAG, LIVE_ANALYSE_PER_QUOTUMDAG } from "./quotum";
import { MAX_EERSTE_SYNCS_PER_NACHT, OPERATIES_EERSTE_SYNC_GEMETEN } from "../tenancy/google-accountkeuze-tekst";
import { ruimVastgelopenCronRuns } from "./cron-sporen";
import { getDateRange13Months, syncClient } from "./orchestrator";
import { laagStandUitRuns, MAANDLAAG } from "./wekelijkse-laag";
import {
  GOOGLE_DAGQUOTA, OPERATIES_PER_NACHTSYNC, OPERATIES_PER_SYNC, OVERDAG_SYNCS_PER_DAG, MAX_ONTDEK_OPERATIES_PER_NACHT,
} from "../tenancy/google-accountkeuze-tekst";

const { check, uitslag } = maakCheck();
const U = Date.UTC;
const st = (tijdzone: string | null, laatsteGedraaid: string | null, laatstePoging: string | null = laatsteGedraaid): NachtKlantStand => ({ tijdzone, laatsteGedraaid, laatstePoging });
const iso = (ms: number) => new Date(ms).toISOString();
const reden = (nu: number, s: NachtKlantStand | null) => nachtBesluit(nu, s).reden;

// ── N1-N3: de overgang vanaf het vaste 08:15 UTC ─────────────────────────────
{
  const oudeRun = "2026-12-11T08:15:00.000Z";
  // Amsterdam: 08:15 UTC = 09:15 lokaal op 11 december.
  check("N1 Amsterdam: dezelfde dag 's middags niet opnieuw (al gedraaid)", reden(U(2026, 11, 11, 14, 7), st("Europe/Amsterdam", oudeRun)) === "al_gedraaid");
  check("N1 Amsterdam: 12 december 01:07 lokaal (00:07 UTC) draait, ~16 uur na de oude run", reden(U(2026, 11, 12, 0, 7), st("Europe/Amsterdam", oudeRun)) === "venster");
  check("N1 Amsterdam: 23:07 UTC (00:07 lokaal op 12 december) nog niet", reden(U(2026, 11, 11, 23, 7), st("Europe/Amsterdam", oudeRun)) === "buiten_venster");
  check("N1 Amsterdam: 03:07 lokaal (02:07 UTC, het oude venster) is na het venster", nachtBesluit(U(2026, 11, 12, 2, 7), st("Europe/Amsterdam", "2026-12-11T00:07:00Z")).reden !== "venster");
  // Los Angeles: 08:15 UTC = 00:15 lokaal op 11 december.
  check("N2 Los Angeles: het venster van 11 december (09:07 UTC) ziet de oude run op dezelfde lokale datum: geen dubbele",
    reden(U(2026, 11, 11, 9, 7), st("America/Los_Angeles", oudeRun)) === "al_gedraaid");
  check("N2 Los Angeles: 12 december 00:07 lokaal, 23,9 uur later: nog niet (buiten venster, onder het vangnet)",
    reden(U(2026, 11, 12, 8, 7), st("America/Los_Angeles", oudeRun)) === "buiten_venster");
  check("N2 Los Angeles: 12 december 01:07 lokaal (09:07 UTC): draait, 24,9 uur na de oude run (onder VANGNET_UUR)",
    reden(U(2026, 11, 12, 9, 7), st("America/Los_Angeles", oudeRun)) === "venster" && (U(2026, 11, 12, 9, 7) - Date.parse(oudeRun)) / 3_600_000 < VANGNET_UUR);
  // Tokio: 08:15 UTC = 17:15 lokaal op 11 december: 11 december was toen nog niet afgesloten.
  check("N3 Tokio: 12 december 01:07 lokaal (11 december 16:07 UTC) draait, 8 uur na de oude run",
    reden(U(2026, 11, 11, 16, 7), st("Asia/Tokyo", oudeRun)) === "venster");
}

// ── N4-N6: tweede kans, vangnet, herpoging, nooit ────────────────────────────
{
  const gisteren = iso(U(2026, 11, 11, 0, 7)); // Amsterdam 01:07 op 11 december, geslaagd
  const mislukt = iso(U(2026, 11, 12, 0, 7)); // 01:07 op 12 december, mislukt
  check("N4 tweede kans: om 02:07 lokaal opnieuw na een mislukte poging om 01:07", reden(U(2026, 11, 12, 1, 7), st("Europe/Amsterdam", gisteren, mislukt)) === "venster");
  check("N4 na het venster (03:07 lokaal, 26 uur na de laatste geslaagde): wachten", reden(U(2026, 11, 12, 2, 7), st("Europe/Amsterdam", gisteren, iso(U(2026, 11, 12, 1, 7)))) === "buiten_venster");
  const tweeMislukt = iso(U(2026, 11, 12, 1, 7));
  check("N5 vangnet: >27 uur zonder geslaagde run, maar de laatste poging 3 uur geleden: herpoging wacht",
    reden(U(2026, 11, 12, 4, 7), st("Europe/Amsterdam", gisteren, tweeMislukt)) === "herpoging");
  check("N5 vangnet: >27 uur en de laatste poging ≥ 6 uur geleden: doet mee, op welk uur ook",
    reden(U(2026, 11, 12, 7, 7), st("Europe/Amsterdam", gisteren, tweeMislukt)) === "vangnet");
  check("N5 een kapotte klant wordt niet elk uur geprobeerd: hoogstens 4 vangnetpogingen per dag",
    Array.from({ length: 24 }, (_, h) => U(2026, 11, 13, h, 7)).reduce<{ n: number; poging: string }>((acc, t) => {
      const b = nachtBesluit(t, st("Europe/Amsterdam", gisteren, acc.poging));
      return b.mee ? { n: acc.n + 1, poging: iso(t) } : acc;
    }, { n: 0, poging: tweeMislukt }).n <= 4 + 2);
  check("N6 nooit gedraaid en nooit geprobeerd (een nieuw account): meteen, via het vangnet", reden(U(2026, 11, 12, 14, 7), st(null, null, null)) === "vangnet");
  check("N6 zonder stand: idem", nachtBesluit(U(2026, 11, 12, 14, 7), undefined).mee);
}

// ── N7: de zomertijdwissels ──────────────────────────────────────────────────
// De wissel valt om 02:00 of 03:00 lokaal, midden in het venster. Het venster telt uren sinds de lokale middernacht: elke
// nacht twee kansen, en per lokale datum precies één geslaagde run (niet nul, niet twee).
{
  const H = 3_600_000;
  check("N7 uren sinds middernacht, gewone dag: 01:07 lokaal is 1 uur 7", sindsLokaleMiddernachtMs(U(2026, 11, 12, 0, 7), "Europe/Amsterdam") === H + 7 * 60_000);
  check("N7 Amsterdam vooruit (28 maart 2027): 01:07 UTC = 03:07 CEST is 2 uur 7 na middernacht",
    sindsLokaleMiddernachtMs(U(2027, 2, 28, 1, 7), "Europe/Amsterdam") === 2 * H + 7 * 60_000 && lokaal(U(2027, 2, 28, 1, 7), "Europe/Amsterdam").uur === 3);
  check("N7 Amsterdam terug (25 oktober 2026): 01:07 UTC = 02:07 CET is 3 uur 7 na middernacht",
    sindsLokaleMiddernachtMs(U(2026, 9, 25, 1, 7), "Europe/Amsterdam") === 3 * H + 7 * 60_000 && lokaal(U(2026, 9, 25, 1, 7), "Europe/Amsterdam").uur === 2);
  check("N7 Los Angeles terug (1 november 2026): 09:07 UTC = 01:07 PST is 2 uur 7 na middernacht",
    sindsLokaleMiddernachtMs(U(2026, 10, 1, 9, 7), "America/Los_Angeles") === 2 * H + 7 * 60_000);

  // Uur voor uur (minuut 7) een etmaal en een half rond de lokale datum `dag`. `faalt(n)`: of poging n op `dag` mislukt.
  const speel = (tz: string, dag: string, faalt: (n: number) => boolean) => {
    const [j, m, d] = dag.split("-").map(Number);
    const runs: Array<{ client_id: string; started_at: string; status: string; dataset_results: unknown[] }> = [
      { client_id: "k", started_at: iso(U(j, m - 1, d - 2, 12, 0)), status: "success", dataset_results: [] },
    ];
    const opDag: Array<{ t: number; status: string; reden: string; klok: string }> = [];
    for (let h = -36; h <= 36; h++) {
      const t = U(j, m - 1, d, 0, 7) + h * H;
      const b = nachtBesluit(t, { ...nachtStandUitRuns(runs).get("k")!, tijdzone: tz });
      if (!b.mee) continue;
      const l = lokaal(t, tz);
      const status = l.datum === dag && faalt(opDag.length) ? "failed" : "success";
      runs.push({ client_id: "k", started_at: iso(t), status, dataset_results: [] });
      if (l.datum === dag) opDag.push({ t, status, reden: b.reden, klok: `${String(l.uur).padStart(2, "0")}:${String(l.minuut).padStart(2, "0")}` });
    }
    return opDag;
  };
  const nachten: Array<[string, string, string, string, string]> = [
    // tz, dag, soort, eerste kans (klok), tweede kans (klok)
    ["Europe/Amsterdam", "2027-03-28", "vooruit 02:00 CET -> 03:00 CEST", "01:07", "03:07"],
    ["Europe/Amsterdam", "2026-10-25", "terug 03:00 CEST -> 02:00 CET", "01:07", "02:07"],
    ["America/Los_Angeles", "2027-03-14", "vooruit 02:00 PST -> 03:00 PDT", "01:07", "03:07"],
    ["America/Los_Angeles", "2026-11-01", "terug 02:00 PDT -> 01:00 PST", "01:07", "01:07"],
    // De randen (review 11 december 2026): UTC-12, UTC+14, een zone die om 03:00 wisselt (na het venster), een halfuur
    // zomertijd (Lord Howe, +10:30/+11, wissel om 02:00) en een zone die om middernacht wisselt (Havana: de dag begint
    // in het voorjaar om 01:00, in het najaar komt 00:xx twee keer voor).
    ["Etc/GMT+12", "2026-12-14", "UTC-12, geen zomertijd", "01:07", "02:07"],
    ["Pacific/Kiritimati", "2026-12-14", "UTC+14, geen zomertijd", "01:07", "02:07"],
    ["Europe/Helsinki", "2027-03-28", "vooruit 03:00 EET -> 04:00 EEST", "01:07", "02:07"],
    ["Europe/Helsinki", "2026-10-25", "terug 04:00 EEST -> 03:00 EET", "01:07", "02:07"],
    ["Australia/Lord_Howe", "2026-10-04", "vooruit 02:00 -> 02:30", "01:37", "03:07"],
    ["Australia/Lord_Howe", "2027-04-04", "terug 02:00 -> 01:30", "01:07", "01:37"],
    ["America/Havana", "2027-03-14", "vooruit 00:00 -> 01:00", "02:07", "03:07"],
    ["America/Havana", "2026-11-01", "terug 01:00 -> 00:00", "00:07", "01:07"],
  ];
  for (const [tz, dag, soort, eerste, tweede] of nachten) {
    const goed = speel(tz, dag, () => false);
    check(`N7 ${tz} ${dag} (${soort}): precies één run, in het venster, om ${eerste}`,
      goed.length === 1 && goed[0].status === "success" && goed[0].reden === "venster" && goed[0].klok === eerste, JSON.stringify(goed));
    const eenFout = speel(tz, dag, (n) => n === 0);
    check(`N7 ${tz} ${dag}: faalt de eerste kans, dan is er een tweede in het venster (${tweede}) en precies één geslaagde run`,
      eenFout.length === 2 && eenFout.every((r) => r.reden === "venster") && eenFout[1].klok === tweede && eenFout.filter((r) => r.status === "success").length === 1
        && eenFout[1].t - eenFout[0].t === H, JSON.stringify(eenFout));
    const tweeFout = speel(tz, dag, (n) => n < 2);
    check(`N7 ${tz} ${dag}: falen beide kansen, dan geen derde in het venster maar wel een geslaagde run dezelfde dag (na de herpoging-rem)`,
      tweeFout.filter((r) => r.reden === "venster").length === 2 && tweeFout.filter((r) => r.status === "success").length === 1
        && (tweeFout[2]?.reden === "inhaal" || tweeFout[2]?.reden === "vangnet") && tweeFout[2].t - tweeFout[1].t >= 6 * H, JSON.stringify(tweeFout));
  }
}

// ── N8-N9: een offset van een half uur, een ongeldige tijdzone ───────────────
{
  const india = st("Asia/Kolkata", iso(U(2026, 11, 10, 20, 7)));
  check("N8 India (+5:30): 19:07 UTC is 00:37 lokaal, niet", reden(U(2026, 11, 11, 19, 7), india) === "buiten_venster");
  check("N8 India: 20:07 UTC is 01:37 lokaal, draait", reden(U(2026, 11, 11, 20, 7), india) === "venster");
  check("N8 India: 21:07 UTC is 02:37 lokaal, de tweede kans", reden(U(2026, 11, 11, 21, 7), st("Asia/Kolkata", iso(U(2026, 11, 10, 20, 7)), iso(U(2026, 11, 11, 20, 7)))) === "venster");
  check("N9 ongeldige of lege tijdzone: Europe/Amsterdam", geldigeTijdzone("Mars/Olympus") === STANDAARD_TIJDZONE && geldigeTijdzone(null) === STANDAARD_TIJDZONE && geldigeTijdzone(" Asia/Tokyo ") === "Asia/Tokyo");
  check("N9 de keuze behoudt de volgorde (stalest-first) en zegt waarom de rest wacht", (() => {
    const k = nachtsyncKeuze(U(2026, 11, 12, 0, 7), [{ clientId: "b" }, { clientId: "a" }, { clientId: "c" }], new Map([
      ["a", st("Europe/Amsterdam", "2026-12-11T00:07:00Z")], ["b", st("Europe/Amsterdam", "2026-12-11T00:07:00Z")], ["c", st("America/New_York", "2026-12-11T06:07:00Z")],
    ]));
    return k.draaien.map((d) => d.klant.clientId).join() === "b,a" && k.wachten.length === 1 && k.wachten[0].reden === "al_gedraaid"; // New York: 19:07 lokaal, dezelfde lokale datum als zijn run
  })());
}

// ── N10-N16 ─────────────────────────────────────────────────────────────────
{
  const runs = [
    { client_id: "k1", started_at: "2026-12-10T02:07:00Z", status: "success", dataset_results: [{ name: MAANDLAAG, success: true, laag: { soort: "maand", tijdzone: "Europe/Amsterdam" } }] },
    { client_id: "k1", started_at: "2026-12-11T02:07:00Z", status: "partial", dataset_results: [{ name: MAANDLAAG, success: true, laag: { soort: "maand", tijdzone: "Europe/Brussels" } }] },
    { client_id: "k1", started_at: "2026-12-12T02:07:00Z", status: "failed", dataset_results: [] },
    { client_id: "k2", started_at: "2026-12-12T09:00:00Z", status: "running", dataset_results: null },
  ];
  const s = nachtStandUitRuns(runs);
  check("N10 de stand: tijdzone uit de nieuwste run die hem draagt, partial telt als gedraaid, failed alleen als poging",
    s.get("k1")?.tijdzone === "Europe/Brussels" && s.get("k1")?.laatsteGedraaid === "2026-12-11T02:07:00Z" && s.get("k1")?.laatstePoging === "2026-12-12T02:07:00Z", JSON.stringify(s.get("k1")));
  check("N10 een lopende run is een poging, geen geslaagde", s.get("k2")?.laatsteGedraaid === null && s.get("k2")?.laatstePoging === "2026-12-12T09:00:00Z");
  check("N10 de laagstand van de sync leest de tijdzone ook (nieuwste eerst)",
    laagStandUitRuns([...runs].reverse().filter((r) => r.client_id === "k1")).get(MAANDLAAG)?.tijdzone === "Europe/Brussels");

  check("N11 bureautijdzone: de meest voorkomende, gelijke stand alfabetisch, zonder geldige de standaard",
    bureauTijdzone(["Asia/Tokyo", "Europe/Amsterdam", "Asia/Tokyo", null]) === "Asia/Tokyo" && bureauTijdzone(["Europe/Berlin", "Europe/Amsterdam"]) === "Europe/Amsterdam" && bureauTijdzone([null, "kapot"]) === STANDAARD_TIJDZONE);

  const ontdek = ontdekkingKeuze(U(2026, 11, 11, 23, 2), [
    { agencyId: "A", tijdzone: "Europe/Amsterdam", laatsteRun: "2026-12-10T23:02:00Z", laatstePoging: "2026-12-10T23:02:00Z" }, // 00:02 lokaal: in het venster
    { agencyId: "B", tijdzone: "America/New_York", laatsteRun: "2026-12-11T05:02:00Z", laatstePoging: "2026-12-11T05:02:00Z" }, // 18:02 lokaal: niet
    { agencyId: "C", tijdzone: "Europe/Amsterdam", laatsteRun: "2026-12-11T23:00:00Z", laatstePoging: "2026-12-11T23:00:00Z" }, // vandaag al
  ]);
  check("N12 de ontdekking: per bureau in het uur vóór de nachtsync (00:00-01:00 lokaal), één keer per lokale dag",
    ontdek.draaien.join() === "A" && ontdek.wachten.sort().join() === "B,C", JSON.stringify(ontdek));

  const b = begrensOpQuotumdag(["x", "eerste", "y", "z"], { gebruikt: 1000, plafond: 1550, perNacht: 100, perEerste: 304, isEerste: (k) => k === "eerste", maxEerste: 14, eersteAlGestart: 0 });
  // Sinds de review van 11 december 2026 gaan de bestaande klanten voor de eerste syncs.
  check("N13 het budget per quotumdag: bestaande klanten eerst, wat niet meer past wacht", b.draaien.join() === "x,y,z" && b.uitgesteld.join() === "eerste", JSON.stringify(b));
  check("N13 het budget laat ruimte voor de syncs overdag, de ontdekking, het live plafond en de live lezingen van de analyses, en voor ruim 29 klanten",
    NACHTSYNC_OPERATIES_PER_QUOTUMDAG + OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC + MAX_ONTDEK_OPERATIES_PER_NACHT + LIVE_PLAFOND_PER_QUOTUMDAG + LIVE_ANALYSE_PER_QUOTUMDAG === GOOGLE_DAGQUOTA
      && NACHTSYNC_OPERATIES_PER_QUOTUMDAG >= 29 * OPERATIES_PER_NACHTSYNC * 2, String(NACHTSYNC_OPERATIES_PER_QUOTUMDAG));

  const nu = U(2026, 11, 12, 6, 7); // 22:07 PST op 11 december: de quotumdag begon 11 december 08:00 UTC
  const reset = quotumDagStart(nu);
  check("N14 quotum op deze quotumdag: een statusrij QUOTUM_OP na de reset stopt de uurrun",
    quotumOpDezeQuotumdag([{ last_sync_status: QUOTUM_OP, updated_at: iso(reset + 3_600_000) }], nu));
  check("N14 een QUOTUM_OP van vóór de reset (de vorige quotumdag) niet",
    !quotumOpDezeQuotumdag([{ last_sync_status: QUOTUM_OP, updated_at: iso(reset - 60_000) }, { last_sync_status: "failed", updated_at: iso(nu - 60_000) }], nu));

  const standen = new Map([["vers", st(null, iso(U(2026, 11, 12, 2, 9)))], ["oud", st(null, iso(U(2026, 11, 11, 2, 9)))], ["nooit", st(null, null)]]);
  check("N15 Code Rood na de nachtsync: alleen wie het afgelopen uur gedraaid heeft", [...naNachtsync(standen, U(2026, 11, 12, 2, 50))].join() === "vers");

  check("N16 de einddatum in de tijdzone van het account: 31 december 14:30 UTC is 1 januari in Auckland",
    JSON.stringify(getDateRange13Months(new Date("2026-12-31T14:30:00Z"), "Pacific/Auckland")) === JSON.stringify({ startDate: "2025-11-01", endDate: "2027-01-01" }),
    JSON.stringify(getDateRange13Months(new Date("2026-12-31T14:30:00Z"), "Pacific/Auckland")));
  check("N16 en 11 december 06:00 UTC is nog 10 december in Los Angeles", getDateRange13Months(new Date("2026-12-11T06:00:00Z"), "America/Los_Angeles").endDate === "2026-12-10");
  check("N16 lokaal(): uur en datum", lokaal(U(2026, 11, 11, 18, 7), "Asia/Tokyo").datum === "2026-12-12" && lokaal(U(2026, 11, 11, 18, 7), "Asia/Tokyo").uur === 3);
  check("N16 de kanaalronde één keer per dag (10:07 UTC)", kanaalUur(U(2026, 11, 12, 10, 7)) && !kanaalUur(U(2026, 11, 12, 2, 7)));
}

// ── N17: syncClient tegen de nep-API ─────────────────────────────────────────

const TOKEN = "https://oauth2.googleapis.com/token";
function gaql(v: NepVerzoek): string {
  try { return String((JSON.parse(v.body) as { query?: string }).query ?? "").replace(/\s+/g, " "); } catch { return ""; }
}
const isStroom = (v: NepVerzoek) => v.url.includes("googleAds:searchStream");
const isAccountMaand = (q: string) => /FROM customer\b/.test(q) && /segments\.month/.test(q) && /customer\.currency_code/.test(q);
const van = (q: string) => /segments\.date BETWEEN '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
const tot = (q: string) => /AND '(\d{4}-\d{2}-\d{2})'/.exec(q)?.[1] ?? "";
function maanden(start: string, eind: string): string[] {
  const uit: string[] = [];
  const d = new Date(`${start.slice(0, 7)}-01T00:00:00Z`);
  while (d.toISOString().slice(0, 7) <= eind.slice(0, 7)) { uit.push(d.toISOString().slice(0, 10)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return uit;
}

async function keten(): Promise<void> {
  wisKanaalEnv();
  const nep = installeerNepFetch([]);
  const metrics = { impressions: "100", clicks: "10", costMicros: "20000000", conversions: 2, conversionsValue: 40 };
  const regels = () => [
    { naam: "token", past: (v: NepVerzoek) => v.url === TOKEN, antwoord: { json: { access_token: "at", expires_in: 3600, token_type: "Bearer" } } },
    {
      naam: "accountmaanden", past: (v: NepVerzoek) => isStroom(v) && isAccountMaand(gaql(v)),
      // customer.time_zone alleen als de vraag erom vraagt (zoals Google: een veld dat niet in de SELECT staat, komt niet terug).
      antwoord: (v: NepVerzoek) => ({ json: [{ results: maanden(van(gaql(v)), tot(gaql(v))).map((month) => ({ customer: { currencyCode: "AUD", ...(/customer\.time_zone/.test(gaql(v)) ? { timeZone: "Australia/Sydney" } : {}) }, segments: { month }, metrics })) }] }),
    },
    { naam: "rest", past: (v: NepVerzoek) => isStroom(v), antwoord: { json: [{ results: [] }] } },
  ];
  const sb = new FakeSupabase({ upsertOpSleutel: true });
  sb.faalOp("google_dag_stand", "Could not find the table 'public.google_dag_stand' in the schema cache");
  const nacht = async (nu: Date) => {
    await nep.wachtTotStil();
    nep.zet(regels());
    const res = await syncClient({
      supabase: sb as never,
      credentials: { clientId: "a", clientSecret: "b", refreshToken: `rt-tz-${nu.getTime()}`, developerToken: "d" },
      clientId: "gads-7778889990", customerId: "7778889990", syncType: "scheduled", triggeredBy: "cron", nu,
    });
    await nep.wachtTotStil();
    return { res, vragen: nep.verzoeken.filter(isStroom).map(gaql) };
  };
  // Nacht 1: 10 december 16:07 UTC = 11 december 03:07 in Sydney. De tijdzone is nog niet bekend.
  const n1 = await nacht(new Date("2026-12-10T16:07:00Z"));
  const maandRij = n1.res.datasetResults.find((d) => d.name === MAANDLAAG);
  check("N17 de maandvraag FROM customer vraagt customer.time_zone (0 operaties: dezelfde vraag)", n1.vragen.filter(isAccountMaand).length >= 1 && n1.vragen.filter(isAccountMaand).every((q) => /customer\.time_zone/.test(q)));
  check("N17 de run noteert de tijdzone op de rij van de maandlaag", maandRij?.laag?.tijdzone === "Australia/Sydney", JSON.stringify(maandRij?.laag));
  // Nacht 2: 11 december 16:07 UTC = 12 december 03:07 in Sydney: "vandaag" is daar 12 december.
  const n2 = await nacht(new Date("2026-12-11T16:07:00Z"));
  check("N17 de volgende run rekent vandaag in de tijdzone van het account (12 december in Sydney, niet 11 december UTC)", n2.res.dateRangeEnd === "2026-12-12", n2.res.dateRangeEnd);
  check("N17 en de accountmaanden vragen tot en met die dag", n2.vragen.filter(isAccountMaand).every((q) => tot(q) === "2026-12-12"), JSON.stringify(n2.vragen.filter(isAccountMaand).map(tot)));
  check("N17 de stand van de nachtsync leest de tijdzone uit sync_runs", nachtStandUitRuns((sb.tables.sync_runs ?? []) as never).get("gads-7778889990")?.tijdzone === "Australia/Sydney");
}

// ── N18: vercel.json, de cronroute, de ontdekking, de live lezingen ──────────
{
  const lees = (p: string) => readFileSync(p, "utf8");
  const vercel = JSON.parse(lees("vercel.json")) as { crons: { path: string; schedule: string }[] };
  check("N18 vercel.json: de nachtsync elk uur (minuut 7) en gelijk aan NACHTSYNC_SCHEMA",
    vercel.crons.find((c) => c.path === "/api/sync/cron")?.schedule === "7 * * * *" && NACHTSYNC_SCHEMA === "7 * * * *");
  check("N18 vercel.json: de ontdekking elk uur (minuut 2) en gelijk aan ONTDEKKING_SCHEMA",
    vercel.crons.find((c) => c.path === "/api/cron/google-ontdekking")?.schedule === "2 * * * *" && ONTDEKKING_SCHEMA === "2 * * * *");
  check("N18 de analysecron en Code Rood staan nog steeds niet gepland (besluit eigenaar)", !vercel.crons.some((c) => /trigger-sops|evaluate-code-rood/.test(c.path)));
  const route = lees("app/api/sync/cron/route.ts").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  check("N18 de cronroute plant per tijdzone, bewaakt de quotumdag en draait de kanalen eens per dag",
    /nachtsyncKeuze\(nuMs, gepland, stand\.standen\)/.test(route) && /quotumOpDezeQuotumdag\(/.test(route) && /begrensOpQuotumdag\(/.test(route)
      && /NACHTSYNC_OPERATIES_PER_QUOTUMDAG/.test(route) && /kanaalUur\(nuMs\)/.test(route) && /leesNachtStand\(/.test(route));
  check("N18 een onleesbare stand: geen Google-klant (dicht bij twijfel, anders valt iedereen onder het vangnet)",
    /if \(stand\.fout\) \{[\s\S]{0,200}?gepland = \[\];/.test(route));
  const ontdek = lees("app/api/cron/google-ontdekking/route.ts");
  check("N18 de ontdekking kiest per bureau-tijdzone en geeft alleen die bureaus door", /ontdekkingKeuze\(/.test(ontdek) && /alleenBureaus/.test(ontdek) && /leesOntdekPlanning\(/.test(ontdek));
  const codeRood = lees("app/api/cron/evaluate-code-rood/route.ts");
  check("N18 Code Rood kan na de nachtsync per klant (?na_nachtsync=true)", /na_nachtsync/.test(codeRood) && /naNachtsync\(/.test(codeRood));
  check("N18 geen voorrangsvenster meer voor live lezingen: 08:30 UTC mag (vroeger 'nachtsync')", liveLezingToegestaan(U(2026, 11, 10, 8, 30), 0, 1).ok);
}


// ── N19-N25: review 11 december 2026 ─────────────────────────────────────────
async function review() {
  const lees = (p: string) => readFileSync(p, "utf8");
  // N19: eerste syncs per quotumdag. Een bureau koppelt om 09:00 UTC (na de reset) een MCC met 100 nieuwe accounts; de
  // cron draait elk uur. De teller rekent elke eerdere eerste sync als OPERATIES_PER_SYNC (sync_type backfill).
  {
    const nieuw = Array.from({ length: 100 }, (_, i) => `n${String(i).padStart(3, "0")}`);
    const gedaan = new Set<string>();
    let runs = 0, eerste = 0, echt = 0;
    for (let uur = 0; uur < 7; uur++) {
      const klanten = nieuw.filter((k) => !gedaan.has(k));
      const gebruikt = (runs - eerste) * OPERATIES_PER_NACHTSYNC + eerste * OPERATIES_PER_SYNC;
      const b = begrensOpQuotumdag(klanten, { gebruikt, plafond: NACHTSYNC_OPERATIES_PER_QUOTUMDAG, perNacht: OPERATIES_PER_NACHTSYNC, perEerste: OPERATIES_PER_SYNC, isEerste: () => true, maxEerste: MAX_EERSTE_SYNCS_PER_NACHT, eersteAlGestart: eerste });
      for (const k of b.draaien) { gedaan.add(k); runs++; eerste++; echt += OPERATIES_PER_SYNC; }
    }
    check("N19 zeven uurruns met nieuwe accounts: hoogstens MAX_EERSTE_SYNCS_PER_NACHT eerste syncs per quotumdag (was 14 per uur, 98)", eerste === MAX_EERSTE_SYNCS_PER_NACHT, String(eerste));
    check("N19 en het echte verbruik (conservatief) blijft onder het budget van de quotumdag", echt <= NACHTSYNC_OPERATIES_PER_QUOTUMDAG && eerste * OPERATIES_EERSTE_SYNC_GEMETEN <= NACHTSYNC_OPERATIES_PER_QUOTUMDAG, `${echt}`);
    // 60 nieuwe en 20 bestaande klanten, gebruikt 0: alle 20 bestaande draaien, 14 nieuwe, niets gereserveerd voor wie niet start.
    const mix = [...Array.from({ length: 60 }, (_, i) => ({ id: `n${i}`, eerste: true })), ...Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, eerste: false }))];
    const m = begrensOpQuotumdag(mix, { gebruikt: 0, plafond: NACHTSYNC_OPERATIES_PER_QUOTUMDAG, perNacht: OPERATIES_PER_NACHTSYNC, perEerste: OPERATIES_PER_SYNC, isEerste: (k) => k.eerste, maxEerste: MAX_EERSTE_SYNCS_PER_NACHT, eersteAlGestart: 0 });
    check("N19 60 nieuwe en 20 bestaande: alle bestaande draaien (eerst), 14 nieuwe, de rest wacht op de grens (niet op het budget)",
      m.draaien.filter((k) => !k.eerste).length === 20 && m.draaien.slice(0, 20).every((k) => !k.eerste) && m.draaien.filter((k) => k.eerste).length === MAX_EERSTE_SYNCS_PER_NACHT
        && m.uitgesteld.length === 0 && m.eersteUitgesteld.length === 60 - MAX_EERSTE_SYNCS_PER_NACHT, JSON.stringify({ d: m.draaien.length, u: m.uitgesteld.length, e: m.eersteUitgesteld.length }));
    const route = lees("app/api/sync/cron/route.ts").replace(/\/\/.*$/gm, "");
    check("N19 de route telt eerste syncs apart en merkt ze in sync_runs",
      /\(cronRuns\.aantal - cronRuns\.eerste\) \* OPERATIES_PER_NACHTSYNC \+ cronRuns\.eerste \* OPERATIES_PER_SYNC/.test(route) && /syncType: isEerste\(client\) \? CRON_EERSTE_SYNC_TYPE : "scheduled"/.test(route)
        && !/begrensEersteSyncs/.test(route));
  }

  // N20: een deels geslaagde run om 01:07 krijgt om 02:07 de tweede kans, eenmalig.
  {
    const gisteren = { client_id: "k", started_at: "2026-12-11T00:07:00Z", status: "success", dataset_results: [] };
    const partial = { client_id: "k", started_at: "2026-12-12T00:07:00Z", status: "partial", dataset_results: [{ name: "ads_campaign_daily", success: false, error: "503 UNAVAILABLE" }] };
    const s1 = nachtStandUitRuns([gisteren, partial]).get("k")!;
    check("N20 een partial om 01:07 met een mislukte dagtabel draait om 02:07 opnieuw (was 'al_gedraaid')", reden(U(2026, 11, 12, 1, 7), s1) === "venster", reden(U(2026, 11, 12, 1, 7), s1));
    const s2 = nachtStandUitRuns([gisteren, partial, { ...partial, started_at: "2026-12-12T01:07:00Z" }]).get("k")!;
    check("N20 na twee deels geslaagde pogingen op dezelfde lokale dag: gedraaid (de tweede kans is eenmalig)", reden(U(2026, 11, 12, 2, 7), s2) === "al_gedraaid" && reden(U(2026, 11, 12, 12, 7), s2) === "al_gedraaid");
    const s3 = nachtStandUitRuns([gisteren, { ...partial, status: "success" }]).get("k")!;
    check("N20 een geslaagde run om 01:07: om 02:07 niet opnieuw", reden(U(2026, 11, 12, 1, 7), s3) === "al_gedraaid");
    check("N20 het vangnet telt een partial wel als gedraaid", reden(U(2026, 11, 12, 23, 7), s2) === "buiten_venster");
  }

  // N21: de inhaalregel. Deploy om 20:00 UTC; Tokio's venster van 12 december (16:07-17:07 UTC op 11 december) is voorbij.
  {
    const oudeRun = "2026-12-11T08:15:00.000Z"; // 17:15 JST op 11 december
    const t = Array.from({ length: 40 }, (_, h) => U(2026, 11, 11, 20 + h, 7)).find((x) => nachtBesluit(x, st("Asia/Tokyo", oudeRun)).mee);
    check("N21 Tokio na een late deploy: dezelfde ochtend om 05:07 lokaal ingehaald (was het vangnet, 27,87 uur)", t === U(2026, 11, 11, 20, 7) && nachtBesluit(t!, st("Asia/Tokyo", oudeRun)).reden === "inhaal", String(t && iso(t)));
    const kiri = Array.from({ length: 40 }, (_, h) => U(2026, 11, 11, 20 + h, 7)).find((x) => nachtBesluit(x, st("Pacific/Kiritimati", oudeRun)).mee);
    check("N21 Kiritimati (+14) en Etc/GMT+12: binnen 27 uur na de oude run", !!kiri && (kiri - Date.parse(oudeRun)) / 3_600_000 <= 27
      && (Array.from({ length: 40 }, (_, h) => U(2026, 11, 11, 20 + h, 7)).find((x) => nachtBesluit(x, st("Etc/GMT+12", oudeRun)).mee)! - Date.parse(oudeRun)) / 3_600_000 <= 27);
    check("N21 de inhaalregel houdt de herpoging-rem: een mislukte poging om 02:07 wacht 6 uur",
      reden(U(2026, 11, 12, 3, 7), st("Europe/Amsterdam", "2026-12-11T00:07:00Z", "2026-12-12T01:07:00Z")) === "buiten_venster"
        && reden(U(2026, 11, 12, 7, 7), st("Europe/Amsterdam", "2026-12-11T12:00:00Z", "2026-12-12T01:07:00Z")) === "inhaal");
    check("N21 vóór het venster (00:00-01:00 lokaal) geen inhaal", reden(U(2026, 11, 11, 23, 7), st("Europe/Amsterdam", "2026-12-11T00:07:00Z")) === "buiten_venster");
    check("N21 de ontdekking haalt niet in (die hoort vóór de nachtsync)", ontdekkingKeuze(U(2026, 11, 12, 9, 2), [{ agencyId: "A", tijdzone: "Europe/Amsterdam", laatsteRun: "2026-12-11T12:00:00Z", laatstePoging: "2026-12-11T12:00:00Z" }]).draaien.length === 0);
  }

  // N22: het kanaaluur niet in het Amsterdamse nachtvenster, en na middernacht in Amerika (winter en zomer).
  {
    const momenten = [U(2026, 11, 12, KANAAL_UUR_UTC, 7), U(2026, 6, 12, KANAAL_UUR_UTC, 7)];
    check("N22 het kanaaluur valt niet in het nachtvenster [01:00, 03:00) in Europe/Amsterdam, winter en zomer",
      NACHT_VAN_UUR === 1 && NACHT_TOT_UUR === 3
        && momenten.every((t) => { const u = sindsLokaleMiddernachtMs(t, STANDAARD_TIJDZONE) / 3_600_000; return u < NACHT_VAN_UUR || u >= NACHT_TOT_UUR; }), momenten.map((t) => lokaal(t, STANDAARD_TIJDZONE).uur).join());
    check("N22 op het kanaaluur is het in Los Angeles en Honolulu al dezelfde datum als in UTC (gisteren daar afgesloten)",
      momenten.every((t) => ["America/Los_Angeles", "Pacific/Honolulu", "America/New_York"].every((tz) => lokaal(t, tz).datum === iso(t).slice(0, 10))));
  }

  // N23: een dagquotumfout in een deels geslaagde run stopt de volgende uurruns.
  {
    const nu = U(2026, 11, 12, 6, 7);
    const reset = quotumDagStart(nu);
    const run = (fout: string, naam = "ads_campaign_daily") => ({ started_at: iso(reset + 3_600_000), dataset_results: [{ name: "ads_account_monthly", success: true }, { name: naam, success: false, error: fout }] });
    const dag = "ophalen mislukt: getCampaignMetricsByDay (Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests. Retry in 37583 seconds.)";
    check("N23 een partial met een dagquotumfout: quotum op deze quotumdag", dagquotumInRuns([run(dag)], nu));
    check("N23 niet: een kort quotum, de PMax-zoekcategorieën (quotum per account), of een run van vóór de reset",
      !dagquotumInRuns([run("RESOURCE_TEMPORARILY_EXHAUSTED 429")], nu) && !dagquotumInRuns([run(dag, "ads_pmax_search_categories")], nu)
        && !dagquotumInRuns([{ ...run(dag), started_at: iso(reset - 60_000) }], nu));
    const route = lees("app/api/sync/cron/route.ts").replace(/\/\/.*$/gm, "");
    check("N23 de route leest de dagquotumfouten uit sync_runs", /leesDagquotumRunsDezeQuotumdag\(supabase, nuMs\)/.test(route) && /quotumOpDezeQuotumdag\(quotumRijen\.rijen, nuMs\) \|\| quotumRuns\.op/.test(route));
  }

  // N24/N25: vastgelopen cronruns op failed; een recente blijft lopen.
  {
    const sb = new FakeSupabase();
    const nu = U(2026, 11, 12, 3, 7);
    sb.tables.sync_runs = [
      { id: "oud", triggered_by: "cron", status: "running", started_at: iso(nu - 3_600_000) },
      { id: "nu", triggered_by: "cron", status: "running", started_at: iso(nu - 60_000) },
      { id: "eerste", triggered_by: "eerste_sync", status: "running", started_at: iso(nu - 3_600_000) },
    ];
    await ruimVastgelopenCronRuns(sb as never, nu, 600_000);
    const st2 = (id: string) => (sb.tables.sync_runs as Array<Record<string, unknown>>).find((r) => r.id === id)?.status;
    check("N25 een cronrun die een uur op 'running' staat: failed; een lopende en een eerste-sync-reservering niet", st2("oud") === "failed" && st2("nu") === "running" && st2("eerste") === "running",
      JSON.stringify(sb.tables.sync_runs));
  }
}

keten().then(review).then(() => {
  const { passed, failed } = uitslag();
  console.log(`\nnacht-tijdzone: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
