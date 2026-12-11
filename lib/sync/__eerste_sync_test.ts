// De automatische eerste sync na het toevoegen van Google-accounts (lib/sync/eerste-sync.ts).
// Draaien: tsx --tsconfig ./tsconfig.json lib/sync/__eerste_sync_test.ts
//
// Besluit eigenaar (8 december 2026): "Ik ga niet alles met de hand aanklikken." Deze test houdt vast
// dat een nieuw account vanzelf een eerste sync krijgt, NA het antwoord (after), begrensd (per keer, per
// dag, twee tegelijk, binnen de tijd van de route), alleen voor klanten van het eigen bureau, en dat wat
// niet past naar de nachtsync gaat.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FakeSupabase } from "../decision/__fake_supabase";
import {
  kiesEersteSync, planEersteSync, draaiEersteSync, reserveer, lopendeSync,
  EERSTE_SYNC_PER_KEER, EERSTE_SYNC_PER_DAG, EERSTE_SYNC_GELIJKTIJDIG, EERSTE_SYNC_ACTIEF, EERSTE_SYNC_MARGE_MS, EERSTE_SYNC_BRON,
  DAGPLAFOND_BRONNEN, LOPEND_BINNEN_MS,
  type EersteSyncDeps,
} from "./eerste-sync";
import { quotumDagStart, QUOTUM_OP } from "./quotum";
import { eersteSyncTekst, leesEersteSync } from "./eerste-sync-tekst";
import { MAX_EEN_NACHT, MAX_SYNC_ALLE, syncBelofte } from "../tenancy/google-accountkeuze-tekst";
import type { SyncResult } from "./orchestrator";
import type { Klant } from "../tenancy/klanten";

let passed = 0, failed = 0;
function check(name: string, cond: boolean, detail = "") {
  if (cond) { passed++; console.log("  PASS  " + name); }
  else { failed++; console.log("  FAIL  " + name + "  " + detail); }
}

const A = "bureau-a";
const NU = Date.parse("2026-12-08T19:00:00Z");
const MAX_MS = 300_000;

function klant(clientId: string, agencyId: string | null = A, externId: string | null = clientId.replace(/\D/g, "")): Klant {
  return { id: `id-${clientId}`, clientId, naam: clientId, bron: "google-ads", externId, agencyId };
}

function resultaat(clientId: string, status: SyncResult["status"] = "success"): SyncResult {
  return {
    runId: `run-${clientId}`, clientId, status, startedAt: "", finishedAt: "", datasetsAttempted: 1, datasetsSucceeded: 1,
    datasetsFailed: 0, totalRowsWritten: 1, datasetResults: [], dateRangeStart: "", dateRangeEnd: "", errorSummary: null, toegangsfout: null, quotum: null,
  };
}

/** Nep-afhankelijkheden: een klok, een telling van gelijktijdige syncs, wat er gesynct is. */
function nepDeps(opties: { klanten?: Record<string, Klant | null>; toegangOk?: boolean; duurMs?: number; gooitBij?: string; gooitMet?: string; quotumBij?: string } = {}) {
  let klok = NU;
  let actief = 0;
  let maxActief = 0;
  const gesynct: { clientId: string; customerId: string; triggeredBy?: string; syncType: string; runId?: string }[] = [];
  const toegangVerwerkt: string[] = [];
  const deps: EersteSyncDeps = {
    nu: () => klok,
    toegang: (async (_db: unknown, agencyId: string) => opties.toegangOk === false
      ? { ok: false, toestand: "niet_gekoppeld", agencyId, melding: "x" }
      : { ok: true, credentials: { clientId: "c", clientSecret: "s", refreshToken: "r" }, agencyId }) as never,
    klant: (async (_db: unknown, id: string) => (opties.klanten && id in opties.klanten ? opties.klanten[id] : klant(id))) as never,
    sync: (async (o: { clientId: string; customerId: string; triggeredBy?: string; syncType: string; runId?: string }) => {
      actief++;
      maxActief = Math.max(maxActief, actief);
      gesynct.push({ clientId: o.clientId, customerId: o.customerId, triggeredBy: o.triggeredBy, syncType: o.syncType, runId: o.runId });
      await new Promise((r) => setTimeout(r, 5));
      klok += opties.duurMs ?? 1000;
      actief--;
      if (opties.gooitBij === o.clientId) throw new Error(opties.gooitMet ?? "kapot");
      if (opties.quotumBij === o.clientId) {
        // Zoals de orchestrator na een 429 op het dagquotum (8 december 2026): failed, met quotum.
        return { ...resultaat(o.clientId, "failed"), datasetsSucceeded: 0, datasetsFailed: 1, totalRowsWritten: 0, quotum: { retrySeconden: 37583 },
          errorSummary: "API fetch failed: Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests. Retry in 37583 seconds." };
      }
      return resultaat(o.clientId);
    }) as never,
    verwerkToegang: (async (_db: unknown, inp: { agencyId: string }) => { toegangVerwerkt.push(inp.agencyId); return { gemarkeerd: false }; }) as never,
  };
  return { deps, gesynct, toegangVerwerkt, maxActief: () => maxActief, zetKlok: (ms: number) => { klok = ms; } };
}

/** Een database waarin sync_runs niet te lezen is. */
function kapotteSb(): FakeSupabase {
  const sb = new FakeSupabase();
  sb.faalOp("sync_runs", "niet leesbaar");
  return sb;
}

/** Plant en draait in één keer, zoals de route plus after(): het plan, de ingeplande taken, de syncs. */
async function plan(sb: FakeSupabase, ids: string[], n: ReturnType<typeof nepDeps>, uitkomst = "toegevoegd") {
  const taken: (() => Promise<void>)[] = [];
  const p = await planEersteSync(sb as never, { agencyId: A, resultaten: ids.map((clientId) => ({ uitkomst, clientId })), startMs: NU, maxDurationMs: MAX_MS }, (t) => { taken.push(t); }, n.deps);
  return { p, taken };
}

function eersteSyncRijen(sb: FakeSupabase) {
  return (sb.tables.sync_runs ?? []).filter((r) => r.triggered_by === EERSTE_SYNC_BRON);
}

async function main() {
  console.log("kiesEersteSync (puur)");
  {
    const p = kiesEersteSync([
      { uitkomst: "toegevoegd", clientId: "gads-1" },
      { uitkomst: "al_gekoppeld", clientId: "gads-2" },
      { uitkomst: "gekoppeld", clientId: "gads-3" },
      { uitkomst: "fout" },
      { uitkomst: "toegevoegd", clientId: "gads-1" },
      { uitkomst: "overgeslagen", clientId: "gads-4" },
      { uitkomst: "toegevoegd", clientId: "gads-5" },
      { uitkomst: "toegevoegd", clientId: "gads-6" },
    ]);
    check("alleen toegevoegd en gekoppeld, ontdubbeld, in volgorde", JSON.stringify([...p.nu, ...p.nacht]) === JSON.stringify(["gads-1", "gads-3", "gads-5", "gads-6"]), JSON.stringify(p));
    check(`hoogstens ${EERSTE_SYNC_PER_KEER} nu, de rest naar de nacht`, p.nu.length === EERSTE_SYNC_PER_KEER && p.nacht.length === 1, JSON.stringify(p));
    check("al gekoppeld krijgt geen nieuwe eerste sync", !p.nu.includes("gads-2") && !p.nacht.includes("gads-2"));
    check("de grenzen zijn klein (quota: ~220 operaties per eerste sync, 2.880 per dag)",
      EERSTE_SYNC_PER_KEER <= 3 && EERSTE_SYNC_PER_DAG <= 6 && EERSTE_SYNC_GELIJKTIJDIG <= 2 && EERSTE_SYNC_ACTIEF <= 3);
    check("het dagplafond telt ook de handmatige syncs (die halen ook 13 maanden op)", DAGPLAFOND_BRONNEN.includes("api" as never) && DAGPLAFOND_BRONNEN.includes(EERSTE_SYNC_BRON as never));
  }

  console.log("planEersteSync: beslist vóór het antwoord, het werk staat erachter");
  {
    const sb = new FakeSupabase();
    const n = nepDeps();
    const { p, taken } = await plan(sb, ["gads-11"], n);
    check("plan: nu is wat echt gereserveerd is", JSON.stringify(p) === JSON.stringify({ nu: ["gads-11"], nacht: [], redenen: [] }), JSON.stringify(p));
    const rij = eersteSyncRijen(sb);
    check("de plaats staat vóór het antwoord in sync_runs (running, eerste_sync)", rij.length === 1 && rij[0].client_id === "gads-11" && rij[0].status === "running" && rij[0].google_ads_customer_id === "11", JSON.stringify(rij));
    check("één taak ingepland, nog niets gesynct (de aanvraag wacht niet op de sync)", taken.length === 1 && n.gesynct.length === 0);
    await taken[0]();
    check("de taak synct de klant op de GERESERVEERDE rij, met triggeredBy eerste_sync", n.gesynct.length === 1 && n.gesynct[0].clientId === "gads-11" && n.gesynct[0].customerId === "11" && n.gesynct[0].triggeredBy === EERSTE_SYNC_BRON && n.gesynct[0].runId === rij[0].id, JSON.stringify(n.gesynct));
    check("en verwerkt een eventuele toegangsfout voor het bureau", n.toegangVerwerkt.length === 1 && n.toegangVerwerkt[0] === A);

    const leeg = await plan(sb, ["gads-2"], n, "al_gekoppeld");
    check("geen nieuwe klant: niets ingepland", leeg.taken.length === 0 && leeg.p.nu.length === 0 && leeg.p.nacht.length === 0);
  }
  {
    const sb = new FakeSupabase();
    const n = nepDeps();
    const p = await planEersteSync(sb as never, { agencyId: A, resultaten: [{ uitkomst: "toegevoegd", clientId: "gads-12" }], startMs: NU, maxDurationMs: MAX_MS }, () => { throw new Error("after buiten een aanvraag"); }, n.deps);
    check("after werpt: geen fout naar de route, alles naar de nacht", p.nu.length === 0 && p.nacht.includes("gads-12") && p.redenen.includes("planning"), JSON.stringify(p));
    check("after werpt: de reservering is weer vrijgegeven", eersteSyncRijen(sb).length === 0, JSON.stringify(sb.tables.sync_runs));
  }
  {
    const n = nepDeps();
    const { p, taken } = await plan(kapotteSb(), ["gads-13"], n);
    check("sync_runs niet te lezen: niets gestart, naar de nacht (gedeelde quota)", p.nu.length === 0 && p.nacht.includes("gads-13") && taken.length === 0, JSON.stringify(p));
  }
  {
    // Het achtergrondwerk werpt nooit, ook niet als de sync zelf werpt.
    const sb = new FakeSupabase();
    const n = nepDeps({ gooitBij: "gads-14" });
    const { taken } = await plan(sb, ["gads-14"], n);
    let geworpen = false;
    try { await taken[0](); } catch { geworpen = true; }
    check("het achtergrondwerk werpt nooit", !geworpen && taken.length === 1);
  }

  console.log("planEersteSync: alleen wat echt toegelaten is staat in nu");
  {
    // Het dagplafond: vandaag al PER_DAG - 2 eerste syncs en 1 handmatige; gisteren telt niet.
    const sb = new FakeSupabase();
    sb.seed("sync_runs", [
      ...Array.from({ length: EERSTE_SYNC_PER_DAG - 2 }, (_, i) => ({ client_id: `oud-${i}`, triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-08T08:00:00Z" })),
      { client_id: "gisteren", triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-07T23:59:00Z" },
      { client_id: "handmatig", triggered_by: "api", status: "success", started_at: "2026-12-08T09:00:00Z" },
      { client_id: "nacht", triggered_by: "cron", status: "success", started_at: "2026-12-08T05:01:00Z" },
    ]);
    const n = nepDeps();
    const { p, taken } = await plan(sb, ["gads-1", "gads-2", "gads-3"], n);
    check("dagplafond (handmatig telt mee, cron niet): nog één in nu, de rest naar de nacht", JSON.stringify(p.nu) === JSON.stringify(["gads-1"]) && JSON.stringify(p.nacht) === JSON.stringify(["gads-2", "gads-3"]), JSON.stringify(p));
    check("dagplafond: de reden staat erbij", JSON.stringify(p.redenen) === JSON.stringify(["dagplafond"]), JSON.stringify(p.redenen));
    check("dagplafond: alleen de toegelaten reservering blijft staan", eersteSyncRijen(sb).filter((r) => r.status === "running").map((r) => r.client_id).join() === "gads-1");
    await taken[0]();
    check("dagplafond: alleen die ene gesynct", n.gesynct.map((g) => g.clientId).join() === "gads-1");
  }
  {
    // Review 8 december 2026: plafond bereikt gaf toch "loopt nu". Nu: nu = [].
    const sb = new FakeSupabase();
    sb.seed("sync_runs", Array.from({ length: EERSTE_SYNC_PER_DAG }, (_, i) => ({ client_id: `oud-${i}`, triggered_by: i % 2 ? "api" : EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-08T10:00:00Z" })));
    const n = nepDeps();
    const { p, taken } = await plan(sb, ["gads-1", "gads-2"], n);
    check("dagplafond bereikt: nu is leeg, alles naar de nacht, niets ingepland", p.nu.length === 0 && p.nacht.length === 2 && taken.length === 0 && p.redenen.includes("dagplafond"), JSON.stringify(p));
    check("dagplafond bereikt: geen reservering blijft staan", eersteSyncRijen(sb).filter((r) => r.status === "running").length === 0);
  }
  {
    const n = nepDeps({ toegangOk: false });
    const sb = new FakeSupabase();
    const { p, taken } = await plan(sb, ["gads-1"], n);
    check("geen bruikbare bureaukoppeling: nu leeg, reden koppeling, niets ingepland of vastgelegd", p.nu.length === 0 && p.nacht.includes("gads-1") && p.redenen.includes("koppeling") && taken.length === 0 && eersteSyncRijen(sb).length === 0, JSON.stringify(p));
  }
  {
    const n = nepDeps({ klanten: { "gads-1": klant("gads-1", "bureau-b"), "gads-2": klant("gads-2", A, null), "gads-3": null } });
    const sb = new FakeSupabase();
    const { p, taken } = await plan(sb, ["gads-1", "gads-2", "gads-3"], n);
    check("klant van een ander bureau, zonder klantnummer of onbekend: geen eerste sync, niet in nu", p.nu.length === 0 && taken.length === 0 && eersteSyncRijen(sb).length === 0, JSON.stringify(p));
  }
  {
    const sb = new FakeSupabase();
    sb.seed("sync_runs", [{ client_id: "gads-1", triggered_by: "api", status: "running", started_at: new Date(NU - 60_000).toISOString() }]);
    const n = nepDeps();
    const { p, taken } = await plan(sb, ["gads-1", "gads-2"], n);
    await taken[0]?.();
    check("er loopt al een sync voor de klant: hij loopt (nu), maar geen tweede", p.nu.includes("gads-1") && n.gesynct.map((g) => g.clientId).join() === "gads-2" && eersteSyncRijen(sb).every((r) => r.client_id === "gads-2"), JSON.stringify({ p, g: n.gesynct }));
  }
  {
    // Platformbreed hoogstens EERSTE_SYNC_ACTIEF tegelijk: er lopen er al ACTIEF - 1 van een ander bureau.
    const sb = new FakeSupabase();
    sb.seed("sync_runs", Array.from({ length: EERSTE_SYNC_ACTIEF - 1 }, (_, i) => ({ client_id: `ander-${i}`, triggered_by: EERSTE_SYNC_BRON, status: "running", started_at: new Date(NU - 60_000).toISOString() })));
    const n = nepDeps();
    const { p } = await plan(sb, ["gads-1", "gads-2"], n);
    check("gelijktijdig over aanvragen heen: nog één, de rest naar de nacht met reden actief", p.nu.length === 1 && p.nacht.length === 1 && p.redenen.includes("actief"), JSON.stringify(p));
  }
  {
    // Review 8 december 2026: twee aanvragen tegelijk lazen dezelfde telling en kwamen samen boven het
    // plafond. Nu: eerst reserveren, dan tellen. Er is ruimte voor 2 vandaag; twee bureaus vragen er elk 2.
    const sb = new FakeSupabase();
    sb.seed("sync_runs", Array.from({ length: EERSTE_SYNC_PER_DAG - 2 }, (_, i) => ({ client_id: `oud-${i}`, triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-08T08:00:00Z" })));
    const n1 = nepDeps();
    const n2 = nepDeps();
    const [a, b] = await Promise.all([plan(sb, ["gads-1", "gads-2"], n1), plan(sb, ["gads-3", "gads-4"], n2)]);
    await Promise.all([...a.taken, ...b.taken].map((t) => t()));
    const vandaag = (sb.tables.sync_runs ?? []).filter((r) => String(r.started_at) >= "2026-12-08" && DAGPLAFOND_BRONNEN.includes(r.triggered_by as never));
    console.log(`    (gelijktijdig: ${a.p.nu.length} + ${b.p.nu.length} toegelaten van de 2 plaatsen)`);
    check("twee gelijktijdige aanvragen: samen niet boven het dagplafond", a.p.nu.length + b.p.nu.length <= 2 && vandaag.length <= EERSTE_SYNC_PER_DAG, JSON.stringify({ a: a.p, b: b.p, n: vandaag.length }));
    check("twee gelijktijdige aanvragen: gesynct is wat in nu stond", n1.gesynct.length + n2.gesynct.length === a.p.nu.length + b.p.nu.length);
    // En de volgende aanvraag, na afloop, krijgt de resterende ruimte gewoon.
    const n3 = nepDeps();
    const c = await plan(sb, ["gads-5", "gads-6", "gads-7"], n3);
    check("daarna: precies de resterende ruimte", c.p.nu.length === Math.max(0, 2 - (a.p.nu.length + b.p.nu.length)), JSON.stringify({ a: a.p.nu, b: b.p.nu, c: c.p }));
  }
  {
    // Meer dan PER_KEER in één keer: de rest naar de nacht met reden per_keer.
    const n = nepDeps();
    const { p } = await plan(new FakeSupabase(), ["gads-1", "gads-2", "gads-3", "gads-4"], n);
    check("meer dan per keer: reden per_keer", p.nu.length === EERSTE_SYNC_PER_KEER && JSON.stringify(p.nacht) === JSON.stringify(["gads-4"]) && p.redenen.includes("per_keer"), JSON.stringify(p));
  }

  console.log("draaiEersteSync: in after()");
  {
    const sb = new FakeSupabase();
    const n = nepDeps();
    const { taken } = await plan(sb, ["gads-1", "gads-2", "gads-3"], n);
    await taken[0]();
    check(`hoogstens ${EERSTE_SYNC_GELIJKTIJDIG} tegelijk`, n.maxActief() <= EERSTE_SYNC_GELIJKTIJDIG && n.maxActief() >= 1, String(n.maxActief()));
    check("alle drie gesynct, als manual met de eigen bron", n.gesynct.length === 3 && n.gesynct.every((g) => g.syncType === "manual" && g.triggeredBy === EERSTE_SYNC_BRON), JSON.stringify(n.gesynct));
  }
  {
    // Tijd: elke sync kost 180 s. Na de eerste ronde (twee tegelijk) is er minder dan de marge over tot
    // de maxDuration (300 s - 130 s = 170 s): de derde start niet meer, en zijn plaats komt vrij.
    const sb = new FakeSupabase();
    const n = nepDeps({ duurMs: 180_000 });
    const { taken } = await plan(sb, ["gads-1", "gads-2", "gads-3"], n);
    const r = eersteSyncRijen(sb);
    const u = await draaiEersteSync(sb as never, { agencyId: A, credentials: { clientId: "c", clientSecret: "s", refreshToken: "r" } as never, reserveringen: r.map((x) => ({ clientId: String(x.client_id), customerId: String(x.google_ads_customer_id), runId: String(x.id) })), startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    const nacht = u.filter((x) => x.status === "nacht").map((x) => x.clientId);
    check("tijd van de route op: geen nieuwe sync, naar de nacht", n.gesynct.length === 2 && JSON.stringify(nacht) === JSON.stringify(["gads-3"]), JSON.stringify(u));
    check("tijd op: de reservering van de niet gestarte is vrijgegeven", !eersteSyncRijen(sb).some((x) => x.client_id === "gads-3"));
    check("(de route plande één taak)", taken.length === 1);
  }
  {
    const sb = new FakeSupabase();
    const n = nepDeps({ gooitBij: "gads-1" });
    const r = await reserveer(sb as never, [{ clientId: "gads-1", customerId: "1" }, { clientId: "gads-2", customerId: "2" }], NU);
    const u = await draaiEersteSync(sb as never, { agencyId: A, credentials: {} as never, reserveringen: r.toegelaten, startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("een sync die werpt: failed, de andere gaat door", u.find((x) => x.clientId === "gads-1")?.status === "failed" && u.find((x) => x.clientId === "gads-2")?.status === "success", JSON.stringify(u));
  }

  {
    // Dagquotum op (lib/sync/quotum.ts): na de klant die de 429 kreeg start er geen volgende. Twee tegelijk:
    // gads-2 liep al naast gads-1 en mag aflopen; gads-3 start niet, geeft zijn plaats vrij en gaat naar de
    // nacht met de quotumzin, niet als kapotte koppeling.
    const sb = new FakeSupabase();
    const n = nepDeps({ quotumBij: "gads-1" });
    const r = await reserveer(sb as never, [{ clientId: "gads-1", customerId: "1" }, { clientId: "gads-2", customerId: "2" }, { clientId: "gads-3", customerId: "3" }], NU);
    const u = await draaiEersteSync(sb as never, { agencyId: A, credentials: {} as never, reserveringen: r.toegelaten, startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    const q1 = u.find((x) => x.clientId === "gads-1");
    const q3 = u.find((x) => x.clientId === "gads-3");
    check("quotum: de klant met de 429 is failed, met de quotumzin (probeer na ...), niet 'koppel opnieuw'",
      q1?.status === "failed" && /dagquotum van de Google Ads API is op/.test(String(q1?.reden)) && /Probeer het na/.test(String(q1?.reden)) && !/koppel/i.test(String(q1?.reden).replace("de koppeling is in orde", "")), JSON.stringify(q1));
    check("quotum: geen volgende sync gestart (alleen de twee die al liepen)", n.gesynct.length === 2 && !n.gesynct.some((g) => g.clientId === "gads-3"), JSON.stringify(n.gesynct));
    check("quotum: de niet gestarte gaat naar de nacht met de quotumreden", q3?.status === "nacht" && /dagquotum/.test(String(q3?.reden)), JSON.stringify(q3));
    check("quotum: zijn reservering is vrijgegeven (geen failed-run)", !eersteSyncRijen(sb).some((x) => x.client_id === "gads-3"));
    const s3 = (sb.tables.client_sync_status ?? []).find((x) => x.client_id === "gads-3");
    check("quotum: de doorgeschoven klant krijgt de statusrij QUOTUM_OP (de badge zegt 'uitgesteld')", s3?.last_sync_status === QUOTUM_OP && s3?.freshness_status === "stale", JSON.stringify(s3));
  }
  {
    // Een sync die WERPT met de quotumfout: ook dan geen volgende (zoals de cron, dagquotumOp in het catch-pad).
    const sb = new FakeSupabase();
    const n = nepDeps({ gooitBij: "gads-1", gooitMet: "Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Too many requests. Retry in 37583 seconds." });
    const r = await reserveer(sb as never, [{ clientId: "gads-1", customerId: "1" }, { clientId: "gads-2", customerId: "2" }, { clientId: "gads-3", customerId: "3" }], NU);
    const u = await draaiEersteSync(sb as never, { agencyId: A, credentials: {} as never, reserveringen: r.toegelaten, startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("quotum via een throw: geen volgende sync, de rest naar de nacht met de quotumreden",
      !n.gesynct.some((g) => g.clientId === "gads-3") && /dagquotum/.test(String(u.find((x) => x.clientId === "gads-1")?.reden)) && u.find((x) => x.clientId === "gads-3")?.status === "nacht", JSON.stringify(u));
  }

  console.log("het dagplafond telt per quotumdag (vanaf de reset, middernacht Pacific), niet per UTC-dag");
  {
    check("quotumDagStart: 19:00 UTC in december -> 08:00 UTC dezelfde dag", new Date(quotumDagStart(Date.parse("2026-12-08T19:00:00Z"))).toISOString() === "2026-12-08T08:00:00.000Z");
    check("quotumDagStart: 01:00 UTC -> 08:00 UTC de dag ervoor", new Date(quotumDagStart(Date.parse("2026-12-09T01:00:00Z"))).toISOString() === "2026-12-08T08:00:00.000Z");
    check("quotumDagStart: 07:59 UTC -> nog de vorige quotumdag", new Date(quotumDagStart(Date.parse("2026-12-09T07:59:00Z"))).toISOString() === "2026-12-08T08:00:00.000Z");
    check("quotumDagStart: 08:00 UTC -> een nieuwe quotumdag", new Date(quotumDagStart(Date.parse("2026-12-09T08:00:00Z"))).toISOString() === "2026-12-09T08:00:00.000Z");
    check("quotumDagStart: in de zomer 07:00 UTC", new Date(quotumDagStart(Date.parse("2026-07-01T12:00:00Z"))).toISOString() === "2026-07-01T07:00:00.000Z");
    check("quotumDagStart: op de dag van de zomertijdwissel (8 maart 2026) middernacht PST = 08:00 UTC", new Date(quotumDagStart(Date.parse("2026-03-08T20:00:00Z"))).toISOString() === "2026-03-08T08:00:00.000Z");

    // Zes syncs gisteravond (na de reset) en het is nu 01:00 UTC: dezelfde quotumdag, dus vol. Per UTC-dag
    // was dit een nieuwe dag geweest met zes nieuwe plaatsen (zo raakte het quotum op 8 december op).
    const NACHT = Date.parse("2026-12-09T01:00:00Z");
    const sb = new FakeSupabase();
    sb.seed("sync_runs", Array.from({ length: EERSTE_SYNC_PER_DAG }, (_, i) => ({ client_id: `avond-${i}`, triggered_by: i % 2 ? "api" : EERSTE_SYNC_BRON, status: "success", started_at: `2026-12-08T2${i % 4}:00:00Z` })));
    const r = await reserveer(sb as never, [{ clientId: "gads-1", customerId: "1" }], NACHT);
    check("01:00 UTC na zes syncs gisteravond: dagplafond, geen plaats", r.toegelaten.length === 0 && r.reden === "dagplafond", JSON.stringify(r));

    // Zes syncs vóór de reset (07:00 tot 07:59 UTC) en het is nu 08:30 UTC: een nieuwe quotumdag.
    const OCHTEND = Date.parse("2026-12-09T08:30:00Z");
    const sb2 = new FakeSupabase();
    sb2.seed("sync_runs", Array.from({ length: EERSTE_SYNC_PER_DAG }, (_, i) => ({ client_id: `vroeg-${i}`, triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: `2026-12-09T07:${String(i * 9).padStart(2, "0")}:00Z` })));
    const r2 = await reserveer(sb2 as never, [{ clientId: "gads-1", customerId: "1" }], OCHTEND);
    check("08:30 UTC na zes syncs vóór de reset: een nieuwe quotumdag, weer plaats", r2.toegelaten.length === 1, JSON.stringify(r2));
  }

  console.log("syncClient werkt de gereserveerde rij bij (geen tweede rij)");
  {
    const orch = readFileSync(join(process.cwd(), "lib/sync/orchestrator.ts"), "utf8");
    check("syncClientRun: met runId een update op die rij, anders een insert", /opts\.runId\s*\?\s*await supabase\.from\("sync_runs"\)\.update\(runVelden\)\.eq\("id", opts\.runId\)/.test(orch));
  }

  console.log("POST /api/sync: geen tweede sync naast een lopende");
  {
    const sb = new FakeSupabase();
    sb.seed("sync_runs", [
      { client_id: "gads-1", triggered_by: EERSTE_SYNC_BRON, status: "running", started_at: new Date(NU - 60_000).toISOString() },
      { client_id: "gads-2", triggered_by: "api", status: "running", started_at: new Date(NU - LOPEND_BINNEN_MS - 60_000).toISOString() },
    ]);
    check("lopendeSync: een running-rij van een minuut geleden", (await lopendeSync(sb as never, "gads-1", NU)) !== null);
    check("lopendeSync: een running-rij van ouder dan het venster telt niet (vastgelopen)", (await lopendeSync(sb as never, "gads-2", NU)) === null);
    check("lopendeSync: leesfout blokkeert de knop niet", (await lopendeSync(kapotteSb() as never, "gads-1", NU)) === null);
    const route = readFileSync(join(process.cwd(), "app/api/sync/route.ts"), "utf8");
    const post = route.slice(route.indexOf("export async function POST"), route.indexOf("export async function GET"));
    check("de route vraagt lopendeSync vóór syncClient en geeft 409", post.indexOf("lopendeSync(") > 0 && post.indexOf("lopendeSync(") < post.indexOf("syncClient(") && /status:\s*409/.test(post));
  }

  console.log("De route (bron)");
  {
    const bron = readFileSync(join(process.cwd(), "app/api/connections/google-ads/accounts/route.ts"), "utf8");
    const post = bron.slice(bron.indexOf("export async function POST"));
    const verwerk = post.indexOf("verwerkAccountKeuzes(");
    const plan = post.indexOf("planEersteSync(");
    check("POST plant de eerste sync, na het vastleggen", verwerk > 0 && plan > verwerk);
    check("en wacht op het plan (de controles en de reservering) vóór het antwoord", /await planEersteSync\(/.test(post));
    check("met after uit next/server", /import\s*\{[^}]*\bafter\b[^}]*\}\s*from\s*"next\/server"/.test(bron) && /planEersteSync\([^;]*,\s*after\s*\)/.test(post));
    check("het plan in het antwoord (voor 'eerste synchronisatie loopt')", /Response\.json\(\{\s*resultaten:\s*uit\.resultaten,\s*eersteSync\s*\}\)/.test(post));
    check("bureau uit de sessie (toegang.agencyId)", /planEersteSync\(db,\s*\{\s*agencyId:\s*toegang\.agencyId/.test(post));
    const max = Number(/export const maxDuration\s*=\s*(\d+)/.exec(bron)?.[1] ?? "0");
    check("maxDuration laat ruimte voor een sync na de marge, en blijft <= 600", max * 1000 - EERSTE_SYNC_MARGE_MS >= 120_000 && max <= 600, String(max));
    check("startMs aan het begin van de aanvraag", post.indexOf("const startMs = Date.now()") >= 0 && post.indexOf("const startMs = Date.now()") < post.indexOf("toegangGoogleAccountkeuze("));
  }

  console.log("De tekst op het scherm");
  {
    check("niets: geen melding", eersteSyncTekst(0, 0) === null);
    check("nu: op de achtergrond gestart (verleden tijd: de melding blijft staan, ook als de syncs al klaar zijn)", String(eersteSyncTekst(2, 0)).startsWith("De eerste synchronisatie is op de achtergrond gestart voor 2 klanten") && !String(eersteSyncTekst(2, 0)).includes("loopt nu"));
    check("enkelvoud", String(eersteSyncTekst(1, 1)).includes("voor 1 klant,") && String(eersteSyncTekst(1, 1)).includes("1 andere klant volgt"));
    // MAX_EEN_NACHT volgt de grens van de dagsync (MAX_EERSTE_SYNCS_PER_NACHT): tot daar belooft de tekst één dagsync.
    const n = Math.max(2, MAX_EEN_NACHT);
    check("nacht noemt het moment van de nachtsync (tussen 01:00 en 03:00 in de tijdzone van het account)", String(eersteSyncTekst(1, n)).includes(`${n} andere klanten volgen in de volgende dagelijkse synchronisatie ('s nachts tussen 01:00 en 03:00 in de tijdzone van het account)`), String(eersteSyncTekst(1, n)));
    check("alleen nacht: niet 'andere'", String(eersteSyncTekst(0, 2)).startsWith("De 2 nieuwe klanten volgen"), String(eersteSyncTekst(0, 2)));
    check("nacht boven MAX_EEN_NACHT: 'de komende dagen', net als syncBelofte", String(eersteSyncTekst(0, MAX_EEN_NACHT + 1)).includes("komende dagen") && !String(eersteSyncTekst(0, MAX_EEN_NACHT)).includes("komende dagen"));
    check("de reden staat erin", String(eersteSyncTekst(0, 1, ["dagplafond"])).includes("handmatige synchronisaties tellen mee") && String(eersteSyncTekst(0, 1, ["koppeling"])).includes("koppel opnieuw"));
    check("leesEersteSync: een oudere server zonder veld geeft leeg", JSON.stringify(leesEersteSync(undefined)) === JSON.stringify({ nu: [], nacht: [], redenen: [] }));
    check("leesEersteSync: alleen tekst en bekende redenen", JSON.stringify(leesEersteSync({ nu: ["a", 3], nacht: "x", redenen: ["dagplafond", "verzonnen"] })) === JSON.stringify({ nu: ["a"], nacht: [], redenen: ["dagplafond"] }));
    check("syncBelofte zonder knop verwijst niet naar een knop",
      !syncBelofte(MAX_SYNC_ALLE, false).includes("hieronder") && syncBelofte(MAX_SYNC_ALLE).includes("hieronder") && syncBelofte(MAX_SYNC_ALLE + 1, false).includes(`tot ${MAX_SYNC_ALLE}`));
  }

  console.log("Het scherm (bron)");
  {
    const ui = readFileSync(join(process.cwd(), "components/settings/google-accounts-sectie.tsx"), "utf8");
    check("de handmatige reeks laat nu EN nacht weg (anders gaat de gespaarde quota alsnog op)", /new Set\(\[\.\.\.eersteSync\.nu, \.\.\.eersteSync\.nacht\]\)/.test(ui) && /const lijst = zelfTeSyncenLijst\.slice\(0, MAX_SYNC_ALLE\)/.test(ui));
    check("de knop per account staat niet blijvend uit voor de eerste sync (de route geeft 409 zolang hij loopt)", !/syncUit=\{[^}]*eersteSync/.test(ui));
    check("syncBelofte alleen voor wat zelf te syncen is, met of zonder knop", /syncBelofte\(zelfTeSyncen, zelfTeSyncen <= MAX_SYNC_ALLE\)/.test(ui) && !/syncBelofte\(nieuweKlanten\.length\)/.test(ui));
    check("de melding krijgt de redenen", /eersteSyncTekst\(eersteSync\.nu\.length, eersteSync\.nacht\.length, eersteSync\.redenen\)/.test(ui));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
