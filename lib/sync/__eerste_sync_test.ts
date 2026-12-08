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
  kiesEersteSync, planEersteSync, draaiEersteSync,
  EERSTE_SYNC_PER_KEER, EERSTE_SYNC_PER_DAG, EERSTE_SYNC_GELIJKTIJDIG, EERSTE_SYNC_MARGE_MS, EERSTE_SYNC_BRON,
  type EersteSyncDeps,
} from "./eerste-sync";
import { eersteSyncTekst, leesEersteSync } from "./eerste-sync-tekst";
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
    datasetsFailed: 0, totalRowsWritten: 1, datasetResults: [], dateRangeStart: "", dateRangeEnd: "", errorSummary: null, toegangsfout: null,
  };
}

/** Nep-afhankelijkheden: een klok, een telling van gelijktijdige syncs, wat er gesynct is. */
function nepDeps(opties: { klanten?: Record<string, Klant | null>; toegangOk?: boolean; duurMs?: number; gooitBij?: string } = {}) {
  let klok = NU;
  let actief = 0;
  let maxActief = 0;
  const gesynct: { clientId: string; customerId: string; triggeredBy?: string; syncType: string }[] = [];
  const toegangVerwerkt: string[] = [];
  const deps: EersteSyncDeps = {
    nu: () => klok,
    toegang: (async (_db: unknown, agencyId: string) => opties.toegangOk === false
      ? { ok: false, toestand: "niet_gekoppeld", agencyId, melding: "x" }
      : { ok: true, credentials: { clientId: "c", clientSecret: "s", refreshToken: "r" }, agencyId }) as never,
    klant: (async (_db: unknown, id: string) => (opties.klanten && id in opties.klanten ? opties.klanten[id] : klant(id))) as never,
    sync: (async (o: { clientId: string; customerId: string; triggeredBy?: string; syncType: string }) => {
      actief++;
      maxActief = Math.max(maxActief, actief);
      gesynct.push({ clientId: o.clientId, customerId: o.customerId, triggeredBy: o.triggeredBy, syncType: o.syncType });
      await new Promise((r) => setTimeout(r, 5));
      klok += opties.duurMs ?? 1000;
      actief--;
      if (opties.gooitBij === o.clientId) throw new Error("kapot");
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
    check("de grenzen zijn klein (quota: ~220 operaties per eerste sync, 2.880 per dag)", EERSTE_SYNC_PER_KEER <= 3 && EERSTE_SYNC_PER_DAG <= 6 && EERSTE_SYNC_GELIJKTIJDIG <= 2);
  }

  console.log("planEersteSync: het werk staat achter het antwoord");
  {
    const sb = new FakeSupabase();
    const n = nepDeps();
    const taken: (() => Promise<void>)[] = [];
    const plan = planEersteSync(sb as never, { agencyId: A, resultaten: [{ uitkomst: "toegevoegd", clientId: "gads-11" }], startMs: NU, maxDurationMs: MAX_MS }, (t) => { taken.push(t); }, n.deps);
    check("plan meteen terug", JSON.stringify(plan) === JSON.stringify({ nu: ["gads-11"], nacht: [] }), JSON.stringify(plan));
    check("één taak ingepland, nog niets gesynct (de aanvraag wacht niet)", taken.length === 1 && n.gesynct.length === 0);
    await taken[0]();
    check("de taak synct de klant, met triggeredBy eerste_sync", n.gesynct.length === 1 && n.gesynct[0].clientId === "gads-11" && n.gesynct[0].customerId === "11" && n.gesynct[0].triggeredBy === EERSTE_SYNC_BRON, JSON.stringify(n.gesynct));
    check("en verwerkt een eventuele toegangsfout voor het bureau", n.toegangVerwerkt.length === 1 && n.toegangVerwerkt[0] === A);

    const niets: unknown[] = [];
    const leeg = planEersteSync(sb as never, { agencyId: A, resultaten: [{ uitkomst: "al_gekoppeld", clientId: "gads-2" }], startMs: NU, maxDurationMs: MAX_MS }, (t) => { niets.push(t); }, n.deps);
    check("geen nieuwe klant: niets ingepland", niets.length === 0 && leeg.nu.length === 0);

    const zonderAfter = planEersteSync(sb as never, { agencyId: A, resultaten: [{ uitkomst: "toegevoegd", clientId: "gads-12" }], startMs: NU, maxDurationMs: MAX_MS }, () => { throw new Error("after buiten een aanvraag"); }, n.deps);
    check("after werpt: geen fout naar de route, alles naar de nacht", zonderAfter.nu.length === 0 && zonderAfter.nacht.includes("gads-12"), JSON.stringify(zonderAfter));

    const metFout = nepDeps({ toegangOk: true });
    let taak: (() => Promise<void>) | null = null;
    planEersteSync(kapotteSb() as never, { agencyId: A, resultaten: [{ uitkomst: "toegevoegd", clientId: "gads-13" }], startMs: NU, maxDurationMs: MAX_MS }, (t) => { taak = t; }, metFout.deps);
    let geworpen = false;
    try { await (taak as unknown as () => Promise<void>)(); } catch { geworpen = true; }
    check("het achtergrondwerk werpt nooit", !geworpen);
  }

  console.log("draaiEersteSync: grenzen");
  {
    const n = nepDeps();
    const u = await draaiEersteSync(new FakeSupabase() as never, { agencyId: A, clientIds: ["gads-1", "gads-2", "gads-3"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check(`hoogstens ${EERSTE_SYNC_GELIJKTIJDIG} tegelijk`, n.maxActief() <= EERSTE_SYNC_GELIJKTIJDIG && n.maxActief() >= 1, String(n.maxActief()));
    check("alle drie gesynct, als manual met de eigen bron", u.filter((x) => x.status === "success").length === 3 && n.gesynct.every((g) => g.syncType === "manual" && g.triggeredBy === EERSTE_SYNC_BRON), JSON.stringify(u));
  }
  {
    // Het dagplafond: er zijn vandaag al PER_DAG - 1 automatische eerste syncs gestart (en een van gisteren).
    const sb = new FakeSupabase();
    sb.seed("sync_runs", [
      ...Array.from({ length: EERSTE_SYNC_PER_DAG - 1 }, (_, i) => ({ client_id: `oud-${i}`, triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-08T08:00:00Z" })),
      { client_id: "gisteren", triggered_by: EERSTE_SYNC_BRON, status: "success", started_at: "2026-12-07T23:59:00Z" },
      { client_id: "handmatig", triggered_by: "api", status: "success", started_at: "2026-12-08T09:00:00Z" },
    ]);
    const n = nepDeps();
    const u = await draaiEersteSync(sb as never, { agencyId: A, clientIds: ["gads-1", "gads-2", "gads-3"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("dagplafond: nog één, de rest naar de nacht", n.gesynct.length === 1 && u.filter((x) => x.status === "nacht").length === 2, JSON.stringify(u));
    check("dagplafond: de reden staat erbij", u.some((x) => x.status === "nacht" && String(x.reden).includes("dagplafond")));
  }
  {
    const n = nepDeps();
    const u = await draaiEersteSync(kapotteSb() as never, { agencyId: A, clientIds: ["gads-1"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("dagtelling niet te lezen: niet starten (gedeelde quota), naar de nacht", n.gesynct.length === 0 && u[0]?.status === "nacht", JSON.stringify(u));
  }
  {
    const n = nepDeps({ toegangOk: false });
    const u = await draaiEersteSync(new FakeSupabase() as never, { agencyId: A, clientIds: ["gads-1"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("geen bruikbare bureaukoppeling: overgeslagen, geen sync", n.gesynct.length === 0 && u[0]?.status === "overgeslagen" && String(u[0]?.reden).includes("niet_gekoppeld"), JSON.stringify(u));
  }
  {
    const n = nepDeps({ klanten: { "gads-1": klant("gads-1", "bureau-b"), "gads-2": klant("gads-2", A, null), "gads-3": null } });
    const u = await draaiEersteSync(new FakeSupabase() as never, { agencyId: A, clientIds: ["gads-1", "gads-2", "gads-3", "gads-4"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("klant van een ander bureau, zonder klantnummer of onbekend: overgeslagen", u.filter((x) => x.status === "overgeslagen").length === 3, JSON.stringify(u));
    // Het dagplafond (6) laat hier alle vier toe; alleen gads-4 is een eigen Google-klant.
    check("alleen de eigen Google-klant gesynct", n.gesynct.length === 1 && n.gesynct[0].clientId === "gads-4", JSON.stringify(n.gesynct));
  }
  {
    const sb = new FakeSupabase();
    sb.seed("sync_runs", [{ client_id: "gads-1", triggered_by: "api", status: "running", started_at: new Date(NU - 60_000).toISOString() }]);
    const n = nepDeps();
    const u = await draaiEersteSync(sb as never, { agencyId: A, clientIds: ["gads-1", "gads-2"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("er loopt al een sync voor de klant: niet dubbel", n.gesynct.map((g) => g.clientId).join() === "gads-2" && u.find((x) => x.clientId === "gads-1")?.status === "overgeslagen", JSON.stringify(u));
  }
  {
    // Tijd: elke sync kost 180 s. Na de eerste ronde (twee tegelijk) is er minder dan de marge over tot
    // de maxDuration (300 s - 130 s = 170 s): de derde start niet meer.
    const n = nepDeps({ duurMs: 180_000 });
    const u = await draaiEersteSync(new FakeSupabase() as never, { agencyId: A, clientIds: ["gads-1", "gads-2", "gads-3"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    const nacht = u.filter((x) => x.status === "nacht").map((x) => x.clientId);
    check("tijd van de route op: geen nieuwe sync, naar de nacht", n.gesynct.length === 2 && JSON.stringify(nacht) === JSON.stringify(["gads-3"]), JSON.stringify(u));
  }
  {
    const n = nepDeps({ gooitBij: "gads-1" });
    const u = await draaiEersteSync(new FakeSupabase() as never, { agencyId: A, clientIds: ["gads-1", "gads-2"], startMs: NU, maxDurationMs: MAX_MS }, n.deps);
    check("een sync die werpt: failed, de andere gaat door", u.find((x) => x.clientId === "gads-1")?.status === "failed" && u.find((x) => x.clientId === "gads-2")?.status === "success", JSON.stringify(u));
  }

  console.log("De route (bron)");
  {
    const bron = readFileSync(join(process.cwd(), "app/api/connections/google-ads/accounts/route.ts"), "utf8");
    const post = bron.slice(bron.indexOf("export async function POST"));
    const verwerk = post.indexOf("verwerkAccountKeuzes(");
    const plan = post.indexOf("planEersteSync(");
    check("POST plant de eerste sync, na het vastleggen", verwerk > 0 && plan > verwerk);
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
    check("nu: loopt op de achtergrond", String(eersteSyncTekst(2, 0)).startsWith("De eerste synchronisatie loopt nu op de achtergrond voor 2 klanten"));
    check("enkelvoud", String(eersteSyncTekst(1, 1)).includes("voor 1 klant,") && String(eersteSyncTekst(1, 1)).includes("1 andere klant volgt"));
    check("nacht noemt 05:00 UTC", String(eersteSyncTekst(0, 4)).includes("4 andere klanten volgen in de nachtelijke synchronisatie (05:00 UTC)"));
    check("leesEersteSync: een oudere server zonder veld geeft leeg", JSON.stringify(leesEersteSync(undefined)) === JSON.stringify({ nu: [], nacht: [] }));
    check("leesEersteSync: alleen tekst", JSON.stringify(leesEersteSync({ nu: ["a", 3], nacht: "x" })) === JSON.stringify({ nu: ["a"], nacht: [] }));
  }

  console.log(`\n${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
