// Test: de nachtsync per ACCOUNTtijdzone (taak 33, besluit eigenaar 11 december 2026; lib/sync/nacht-tijdzone.ts).
// Geen netwerk: de Google-antwoorden komen uit de nep-API (lib/sync/__nep_api.ts), de database is FakeSupabase.
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__nacht_tijdzone_test.ts
//
//   N1-N9   puur: wie doet mee in welke uurrun (venster 03:00-05:00 lokaal, tweede kans, vangnet, herpoging), de
//           overgang vanaf het vaste 08:15 UTC (Amsterdam, Los Angeles, Tokio), de zomertijdwissels, een offset van
//           een half uur, een ongeldige tijdzone
//   N10-N16 puur: de stand uit sync_runs, de bureautijdzone, de ontdekking, het budget per quotumdag, quotum op tot de
//           reset, Code Rood na de nachtsync, de einddatum in de tijdzone van het account
//   N17     syncClient tegen de nep-API: de maandvraag vraagt customer.time_zone, de run noteert hem op de rij van de
//           maandlaag, en de volgende run rekent "vandaag" in die tijdzone
//   N18     vercel.json, de cronroute en de live lezingen: elk uur, de planning per tijdzone, geen voorrangsvenster
//
// Op de code van vóór deze bouw faalt elke groep: lib/sync/nacht-tijdzone.ts bestond niet (de import faalt),
// getDateRange13Months negeerde de tijdzone, de maandvraag vroeg customer.time_zone niet, vercel.json stond op
// "15 8 * * *" en een live lezing om 08:30 UTC werd geweigerd ("nachtsync").

import { readFileSync } from "node:fs";
import { FakeSupabase } from "../decision/__fake_supabase";
import { installeerNepFetch, maakCheck, wisKanaalEnv, type NepVerzoek } from "./__nep_api";
import {
  nachtBesluit, nachtsyncKeuze, nachtStandUitRuns, bureauTijdzone, ontdekkingKeuze, begrensOpQuotumdag, naNachtsync, geldigeTijdzone,
  kanaalUur, lokaal, STANDAARD_TIJDZONE, VANGNET_UUR, type NachtKlantStand,
} from "./nacht-tijdzone";
import { quotumOpDezeQuotumdag, quotumDagStart, liveLezingToegestaan, NACHTSYNC_OPERATIES_PER_QUOTUMDAG, NACHTSYNC_SCHEMA, ONTDEKKING_SCHEMA, QUOTUM_OP, LIVE_PLAFOND_PER_QUOTUMDAG } from "./quotum";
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
  check("N1 Amsterdam: 12 december 03:07 lokaal (02:07 UTC) draait, ~18 uur na de oude run", reden(U(2026, 11, 12, 2, 7), st("Europe/Amsterdam", oudeRun)) === "venster");
  check("N1 Amsterdam: 01:07 UTC (02:07 lokaal) nog niet", reden(U(2026, 11, 12, 1, 7), st("Europe/Amsterdam", oudeRun)) === "buiten_venster");
  // Los Angeles: 08:15 UTC = 00:15 lokaal op 11 december.
  check("N2 Los Angeles: het venster van 11 december (11:07 UTC) ziet de oude run op dezelfde lokale datum: geen dubbele",
    reden(U(2026, 11, 11, 11, 7), st("America/Los_Angeles", oudeRun)) === "al_gedraaid");
  check("N2 Los Angeles: 12 december 02:07 lokaal, 25,9 uur later: nog niet (buiten venster, onder het vangnet)",
    reden(U(2026, 11, 12, 10, 7), st("America/Los_Angeles", oudeRun)) === "buiten_venster");
  check("N2 Los Angeles: 12 december 03:07 lokaal (11:07 UTC): draait, 26,9 uur na de oude run (onder VANGNET_UUR)",
    reden(U(2026, 11, 12, 11, 7), st("America/Los_Angeles", oudeRun)) === "venster" && (U(2026, 11, 12, 11, 7) - Date.parse(oudeRun)) / 3_600_000 < VANGNET_UUR);
  // Tokio: 08:15 UTC = 17:15 lokaal op 11 december: 11 december was toen nog niet afgesloten.
  check("N3 Tokio: 12 december 03:07 lokaal (11 december 18:07 UTC) draait, 10 uur na de oude run",
    reden(U(2026, 11, 11, 18, 7), st("Asia/Tokyo", oudeRun)) === "venster");
}

// ── N4-N6: tweede kans, vangnet, herpoging, nooit ────────────────────────────
{
  const gisteren = iso(U(2026, 11, 11, 2, 7)); // Amsterdam 03:07 op 11 december, geslaagd
  const mislukt = iso(U(2026, 11, 12, 2, 7)); // 03:07 op 12 december, mislukt
  check("N4 tweede kans: om 04:07 lokaal opnieuw na een mislukte poging om 03:07", reden(U(2026, 11, 12, 3, 7), st("Europe/Amsterdam", gisteren, mislukt)) === "venster");
  check("N4 na het venster (05:07 lokaal, 26 uur na de laatste geslaagde): wachten", reden(U(2026, 11, 12, 4, 7), st("Europe/Amsterdam", gisteren, iso(U(2026, 11, 12, 3, 7)))) === "buiten_venster");
  const tweeMislukt = iso(U(2026, 11, 12, 3, 7));
  check("N5 vangnet: >27 uur zonder geslaagde run, maar de laatste poging 3 uur geleden: herpoging wacht",
    reden(U(2026, 11, 12, 6, 7), st("Europe/Amsterdam", gisteren, tweeMislukt)) === "herpoging");
  check("N5 vangnet: >27 uur en de laatste poging ≥ 6 uur geleden: doet mee, op welk uur ook",
    reden(U(2026, 11, 12, 9, 7), st("Europe/Amsterdam", gisteren, tweeMislukt)) === "vangnet");
  check("N5 een kapotte klant wordt niet elk uur geprobeerd: hoogstens 4 vangnetpogingen per dag",
    Array.from({ length: 24 }, (_, h) => U(2026, 11, 13, h, 7)).reduce<{ n: number; poging: string }>((acc, t) => {
      const b = nachtBesluit(t, st("Europe/Amsterdam", gisteren, acc.poging));
      return b.mee ? { n: acc.n + 1, poging: iso(t) } : acc;
    }, { n: 0, poging: tweeMislukt }).n <= 4 + 2);
  check("N6 nooit gedraaid en nooit geprobeerd (een nieuw account): meteen, via het vangnet", reden(U(2026, 11, 12, 14, 7), st(null, null, null)) === "vangnet");
  check("N6 zonder stand: idem", nachtBesluit(U(2026, 11, 12, 14, 7), undefined).mee);
}

// ── N7: de zomertijdwissels ──────────────────────────────────────────────────
{
  // Europe/Amsterdam, terug op zondag 25 oktober 2026 (03:00 CEST -> 02:00 CET, om 01:00 UTC).
  const vorige = iso(U(2026, 9, 24, 1, 7)); // 03:07 CEST op 24 oktober
  check("N7 terugzetten: 01:07 UTC is 02:07 CET, nog niet", reden(U(2026, 9, 25, 1, 7), st("Europe/Amsterdam", vorige)) === "buiten_venster");
  check("N7 terugzetten: 02:07 UTC is 03:07 CET, draait", reden(U(2026, 9, 25, 2, 7), st("Europe/Amsterdam", vorige)) === "venster");
  check("N7 terugzetten: na de run van 02:07 UTC geen tweede op dezelfde lokale datum", reden(U(2026, 9, 25, 3, 7), st("Europe/Amsterdam", iso(U(2026, 9, 25, 2, 7)))) === "al_gedraaid");
  // Vooruit op zondag 28 maart 2027 (02:00 CET -> 03:00 CEST, om 01:00 UTC): 01:07 UTC is 03:07 CEST.
  check("N7 vooruitzetten: 01:07 UTC is 03:07 CEST, draait (23 uur na de vorige)", reden(U(2027, 2, 28, 1, 7), st("Europe/Amsterdam", iso(U(2027, 2, 27, 2, 7)))) === "venster");
  check("N7 vooruitzetten: 00:07 UTC is 01:07 CET, niet", reden(U(2027, 2, 28, 0, 7), st("Europe/Amsterdam", iso(U(2027, 2, 27, 2, 7)))) === "buiten_venster");
}

// ── N8-N9: een offset van een half uur, een ongeldige tijdzone ───────────────
{
  const india = st("Asia/Kolkata", iso(U(2026, 11, 10, 22, 7)));
  check("N8 India (+5:30): 21:07 UTC is 02:37 lokaal, niet", reden(U(2026, 11, 11, 21, 7), india) === "buiten_venster");
  check("N8 India: 22:07 UTC is 03:37 lokaal, draait", reden(U(2026, 11, 11, 22, 7), india) === "venster");
  check("N8 India: 23:07 UTC is 04:37 lokaal, de tweede kans", reden(U(2026, 11, 11, 23, 7), st("Asia/Kolkata", iso(U(2026, 11, 10, 22, 7)), iso(U(2026, 11, 11, 22, 7)))) === "venster");
  check("N9 ongeldige of lege tijdzone: Europe/Amsterdam", geldigeTijdzone("Mars/Olympus") === STANDAARD_TIJDZONE && geldigeTijdzone(null) === STANDAARD_TIJDZONE && geldigeTijdzone(" Asia/Tokyo ") === "Asia/Tokyo");
  check("N9 de keuze behoudt de volgorde (stalest-first) en zegt waarom de rest wacht", (() => {
    const k = nachtsyncKeuze(U(2026, 11, 12, 2, 7), [{ clientId: "b" }, { clientId: "a" }, { clientId: "c" }], new Map([
      ["a", st("Europe/Amsterdam", "2026-12-11T02:07:00Z")], ["b", st("Europe/Amsterdam", "2026-12-11T02:07:00Z")], ["c", st("America/New_York", "2026-12-11T08:07:00Z")],
    ]));
    return k.draaien.map((d) => d.klant.clientId).join() === "b,a" && k.wachten.length === 1 && k.wachten[0].reden === "al_gedraaid"; // New York: 21:07 lokaal, dezelfde lokale datum als zijn run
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

  const ontdek = ontdekkingKeuze(U(2026, 11, 12, 1, 2), [
    { agencyId: "A", tijdzone: "Europe/Amsterdam", laatsteRun: "2026-12-11T01:02:00Z", laatstePoging: "2026-12-11T01:02:00Z" }, // 02:02 lokaal: in het venster
    { agencyId: "B", tijdzone: "America/New_York", laatsteRun: "2026-12-11T07:02:00Z", laatstePoging: "2026-12-11T07:02:00Z" }, // 20:02 lokaal: niet
    { agencyId: "C", tijdzone: "Europe/Amsterdam", laatsteRun: "2026-12-12T00:30:00Z", laatstePoging: "2026-12-12T00:30:00Z" }, // vandaag al
  ]);
  check("N12 de ontdekking: per bureau in het uur vóór de nachtsync (02:00-03:00 lokaal), één keer per lokale dag",
    ontdek.draaien.join() === "A" && ontdek.wachten.sort().join() === "B,C", JSON.stringify(ontdek));

  const b = begrensOpQuotumdag(["x", "eerste", "y", "z"], { gebruikt: 1000, plafond: 1550, perNacht: 100, perEerste: 304, isEerste: (k) => k === "eerste" });
  check("N13 het budget per quotumdag: wat niet meer past wacht, de volgorde blijft", b.draaien.join() === "x,eerste,y" && b.uitgesteld.join() === "z", JSON.stringify(b));
  check("N13 het budget laat ruimte voor de syncs overdag, de ontdekking en het live plafond, en voor ruim 29 klanten",
    NACHTSYNC_OPERATIES_PER_QUOTUMDAG + OVERDAG_SYNCS_PER_DAG * OPERATIES_PER_SYNC + MAX_ONTDEK_OPERATIES_PER_NACHT + LIVE_PLAFOND_PER_QUOTUMDAG <= GOOGLE_DAGQUOTA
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
  check("N16 de kanaalronde één keer per dag (02:07 UTC)", kanaalUur(U(2026, 11, 12, 2, 7)) && !kanaalUur(U(2026, 11, 12, 3, 7)));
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

keten().then(() => {
  const { passed, failed } = uitslag();
  console.log(`\nnacht-tijdzone: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
