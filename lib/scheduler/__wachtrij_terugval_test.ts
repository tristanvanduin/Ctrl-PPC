// Test: zonder vlag of zonder migratie 145 doet trigger-sops wat hij deed, en de beoordeling die uit de route is gehaald
// (lib/scheduler/due-lezen.ts) beslist hetzelfde als de oude lus.
// Draaien: tsx lib/scheduler/__wachtrij_terugval_test.ts
//
// De oude lus staat hieronder letterlijk als referentie (de beslissende regels uit app/api/cron/trigger-sops/route.ts van
// vóór 18 december 2026, met de laatste afronding per item zoals de oude vraag). Op een vaste set (sops uit, twee
// kanalen, venster dicht en open, nachtsync onvolledig, kanaalsync te oud, een onleesbare stand, nooit gedraaid) moeten
// beide dezelfde lijst geven.

import { readFileSync } from "node:fs";
import { leesDue, type DueBeoordeling, type DueLezers } from "./due-lezen";
import { wachtrijVlagAan, wijstOpOntbrekend } from "./wachtrij-db";
import { ALLE_KANALEN, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { CHANNEL_CONFIG, ALLE_SOP_TYPES, type SopChannel } from "@/lib/analysis/sop-channel-config";
import { isSopDue, type SopCadence } from "./sop-cadence";
import { analyseVensterBesluit, kanaalVensterBesluit } from "./sop-venster";
import type { NachtKlantStand } from "@/lib/sync/nacht-tijdzone";
import type { KanaalStand } from "@/lib/sync/kanaal-stand-lezen";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const K2S: Record<Kanaal, SopChannel> = { google: "google_ads", meta: "meta_ads", linkedin: "linkedin_ads", microsoft: "microsoft_ads" };

interface Wereld {
  accounts: Array<{ client_id: string; agency_id: string | null }>;
  sopsUit: Set<string>;
  kanalen: Record<string, Kanaal[]>;
  nacht: { standen: Map<string, NachtKlantStand>; fout: string | null };
  kanaal: { standen: KanaalStand; fout: string | null };
  laatste: Map<string, string>;
}

function lezersVan(w: Wereld): DueLezers {
  return {
    accounts: async () => ({ rijen: w.accounts, fout: null }),
    magSop: async (c) => !w.sopsUit.has(c),
    kanalen: async (c) => w.kanalen[c] ?? [],
    nacht: async () => w.nacht,
    kanaalStand: async () => w.kanaal,
    laatsteAfrondingen: async () => w.laatste,
  };
}

/** De oude lus (beslissing per item, zonder uitvoeren), zoals hij in de route stond. */
function oudeLus(w: Wereld, nuMs: number): DueBeoordeling[] {
  const uit: DueBeoordeling[] = [];
  const klanten = w.accounts.map((r) => r.client_id).filter((id, i, a) => a.indexOf(id) === i).sort();
  const now = new Date(nuMs);
  for (const clientId of klanten) {
    if (w.sopsUit.has(clientId)) { uit.push({ clientId, status: "sops_disabled" }); continue; }
    const kanalen = w.kanalen[clientId] ?? [];
    const sopKanalen = ALLE_KANALEN.filter((k) => kanalen.includes(k)).map((k) => K2S[k]);
    for (const channel of sopKanalen) {
      const syncKanaal = channel === "google_ads" ? null : ({ meta_ads: "meta", linkedin_ads: "linkedin", microsoft_ads: "microsoft" } as const)[channel];
      const laatsteKanaalRun = syncKanaal ? w.kanaal.standen.get(clientId)?.[syncKanaal] ?? null : null;
      const fout = syncKanaal ? w.kanaal.fout : w.nacht.fout;
      if (fout) { uit.push({ clientId, channel, status: "nachtstand_onleesbaar", error: fout }); continue; }
      const venster = syncKanaal ? kanaalVensterBesluit(nuMs, laatsteKanaalRun, "weekly") : analyseVensterBesluit(nuMs, w.nacht.standen.get(clientId));
      if (!venster.mag && (!syncKanaal || venster.reden === "buiten_venster")) {
        uit.push({ clientId, channel, status: venster.reden, tijdzone: venster.tijdzone, lokaalUur: venster.lokaalUur });
        continue;
      }
      for (const cadence of ALLE_SOP_TYPES) {
        const lastRunDate = w.laatste.get(`${clientId}|${CHANNEL_CONFIG[channel].sopTypeKey[cadence]}`) ?? null;
        if (!isSopDue(cadence as SopCadence, lastRunDate, now)) { uit.push({ clientId, channel, cadence, status: "not_due", lastRunDate }); continue; }
        if (syncKanaal) {
          const v = kanaalVensterBesluit(nuMs, laatsteKanaalRun, cadence as SopCadence);
          if (!v.mag) { uit.push({ clientId, channel, cadence, status: v.reden, tijdzone: v.tijdzone, lokaalUur: v.lokaalUur, lastRunDate }); continue; }
        }
        uit.push({ clientId, channel, cadence, status: "due", lastRunDate });
      }
    }
  }
  return uit;
}

function wereld(nachtFout: string | null = null): Wereld {
  const vandaagNacht = "2027-02-03T00:07:00Z"; // 01:07 in Amsterdam
  return {
    accounts: [
      { client_id: "c-sops-uit", agency_id: "a" }, { client_id: "b-twee-kanalen", agency_id: "a" }, { client_id: "a-nooit", agency_id: "b" },
      { client_id: "d-onvolledig", agency_id: "b" }, { client_id: "e-tokio", agency_id: "b" }, { client_id: "b-twee-kanalen", agency_id: "a" },
    ],
    sopsUit: new Set(["c-sops-uit"]),
    kanalen: { "b-twee-kanalen": ["google", "meta"], "a-nooit": ["google"], "d-onvolledig": ["google", "linkedin"], "e-tokio": ["google"], "c-sops-uit": ["google"] },
    nacht: {
      fout: nachtFout,
      standen: new Map<string, NachtKlantStand>([
        ["b-twee-kanalen", { tijdzone: "Europe/Amsterdam", laatsteGedraaid: vandaagNacht, laatstePoging: vandaagNacht, laatsteVolledig: vandaagNacht }],
        ["a-nooit", { tijdzone: "Europe/Amsterdam", laatsteGedraaid: vandaagNacht, laatstePoging: vandaagNacht, laatsteVolledig: vandaagNacht }],
        ["d-onvolledig", { tijdzone: "Europe/Amsterdam", laatsteGedraaid: vandaagNacht, laatstePoging: vandaagNacht, laatsteVolledig: "2027-02-01T00:07:00Z" }],
        ["e-tokio", { tijdzone: "Asia/Tokyo", laatsteGedraaid: null, laatstePoging: null, laatsteVolledig: null }],
      ]),
    },
    kanaal: { fout: null, standen: new Map([["b-twee-kanalen", { meta: "2027-02-02T10:07:00Z" }], ["d-onvolledig", { linkedin: "2027-01-20T10:07:00Z" }]]) as KanaalStand },
    laatste: new Map([
      ["b-twee-kanalen|monthly", "2027-01-02"], ["b-twee-kanalen|weekly", "2027-01-31"], ["b-twee-kanalen|biweekly", "2027-01-10"],
      ["b-twee-kanalen|meta_monthly", "2027-02-01"], ["d-onvolledig|weekly", "2027-01-01"],
    ]),
  };
}

async function main(): Promise<void> {
  for (const [naam, nuMs] of [
    ["03:30 Amsterdam (Google-venster)", Date.parse("2027-02-03T02:30:00Z")],
    ["12:30 UTC (kanaalvenster)", Date.parse("2027-02-03T12:30:00Z")],
    ["overdag buiten elk venster", Date.parse("2027-02-03T09:00:00Z")],
  ] as const) {
    for (const fout of [null, "sync_runs: verbinding weg"]) {
      const w = wereld(fout);
      const nieuw = await leesDue(lezersVan(w), { nuMs });
      if ("fout" in nieuw) { check(`${naam}: leesbaar`, false); continue; }
      const oud = oudeLus(w, nuMs);
      const zonderFout = (l: DueBeoordeling[]) => JSON.stringify(l.map((b) => ({ ...b, error: b.error ? "fout" : undefined })));
      check(`${naam}${fout ? " (nachtstand onleesbaar)" : ""}: due-lezen beslist hetzelfde als de oude lus`, zonderFout(nieuw.beoordelingen) === zonderFout(oud),
        `\n nieuw ${zonderFout(nieuw.beoordelingen).slice(0, 400)}\n oud   ${zonderFout(oud).slice(0, 400)}`);
    }
  }
  // Met negeer_venster: geen venster, alles op due of not_due.
  {
    const w = wereld();
    const n = await leesDue(lezersVan(w), { nuMs: Date.parse("2027-02-03T09:00:00Z"), negeerVenster: true });
    check("negeer_venster: geen vensterredenen", !("fout" in n) && n.beoordelingen.every((b) => ["due", "not_due", "sops_disabled"].includes(b.status)));
  }
  // perCadans (alleen de wachtrij): buiten het venster per cadans, met de reden voor wat due is.
  {
    const w = wereld();
    const n = await leesDue(lezersVan(w), { nuMs: Date.parse("2027-02-03T09:00:00Z"), perCadans: true });
    const b = !("fout" in n) ? n.beoordelingen.filter((x) => x.clientId === "b-twee-kanalen" && x.channel === "google_ads") : [];
    check("perCadans: drie cadansen met due-informatie", b.length === 3 && b.find((x) => x.cadence === "monthly")?.status === "buiten_venster" && b.find((x) => x.cadence === "weekly")?.status === "not_due", JSON.stringify(b));
  }

  // De vlag: alleen precies "aan".
  check("vlag: leeg is uit", !wachtrijVlagAan({}));
  check("vlag: \"Aan\" is uit (een typefout verandert productie niet)", !wachtrijVlagAan({ ANALYSE_WACHTRIJ: "Aan" }));
  check("vlag: aan is aan", wachtrijVlagAan({ ANALYSE_WACHTRIJ: "aan" }));
  check("zonder 145: een ontbrekende tabel of functie wordt herkend", wijstOpOntbrekend({ code: "42P01" }) && wijstOpOntbrekend({ code: "PGRST202" }) && wijstOpOntbrekend({ code: "PGRST205" }) && !wijstOpOntbrekend({ code: "23505" }));

  // De route: het oude pad blijft (limit 1, verwerkDueItem), de wachtrij alleen met vlag EN beschikbaar.
  const route = readFileSync("app/api/cron/trigger-sops/route.ts", "utf8");
  check("route: standaard limit 1", /const DEFAULT_LIMIT = 1;/.test(route));
  check("route: wachtrij alleen met de vlag", /if \(wachtrijVlagAan\(\)\) \{/.test(route));
  check("route: en alleen als 145 er is", /const stand = await db\.beschikbaarheid\(\);/.test(route) && /stand === "ja" && !metFilter/.test(route));
  // Review 19 december 2026: met de vlag aan geen terugval op het oude pad bij een leesfout of een filter.
  check("route: 145 niet te lezen met de vlag aan: 503, geen oude pad", /if \(stand === "fout"\) return Response\.json\(\{ error: "wachtrij_niet_te_lezen"[^\n]*status: 503 \}\);/.test(route));
  check("route: met de vlag aan een filter of negeer_venster zonder dry_run: 409 wachtrij_aan", /stand === "ja" && metFilter && !dryRun/.test(route) && /error: "wachtrij_aan"/.test(route) && /negeerVenster\)/.test(route));
  check("route: het oude pad draait verwerkDueItem", /await verwerkDueItem\(/.test(route));
  check("route: het nieuwe schema is een constante, niet in vercel.json", !readFileSync("vercel.json", "utf8").includes("trigger-sops") && !readFileSync("vercel.json", "utf8").includes("sop-werker"));
  const venster = readFileSync("lib/scheduler/sop-venster.ts", "utf8");
  check("ANALYSE_WACHTRIJ_CRON_SCHEMA staat klaar naast ANALYSE_CRON_SCHEMA", /ANALYSE_WACHTRIJ_CRON_SCHEMA = "5,20,35,50 \* \* \* \*"/.test(venster) && /ANALYSE_CRON_SCHEMA = "45 \* \* \* \*"/.test(venster));
  // De analyse-routes: het plafond met code, de wachtrijmodus om de handler, geen after() voor synthese of portfolio in de modus.
  for (const f of ["weekly", "biweekly", "monthly"]) {
    const bron = readFileSync(`app/api/analysis/${f}/route.ts`, "utf8");
    check(`${f}: het plafond-429 draagt code ai_budget en bron plafond`, /status: 429/.test(bron) && /code: "ai_budget", bron: "plafond"/.test(bron) && !/Response\.json\(\{ error: plafond\.tekst \}, \{ status: 429 \}\)/.test(bron));
    check(`${f}: POST loopt door de wachtrijmodus`, /return metWachtrijModusVoorVerzoek\(request, \(\) => postAnalyse\(request\)\)/.test(bron));
    check(`${f}: geen kale after() meer (synthese en portfolio via vervolgNaRespons)`, !/\bafter\(async/.test(bron) && /vervolgNaRespons\(async/.test(bron));
  }
}

main().then(() => {
  console.log(`wachtrij-terugval: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
