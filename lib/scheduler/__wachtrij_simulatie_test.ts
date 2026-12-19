// Simulatie van de analysewachtrij: een nacht met 150 maandanalyses, met een nepklok, de wachtrij in het geheugen
// (lib/scheduler/__wachtrij_geheugen.ts, hetzelfde contract en dezelfde regels als de database) en een nep-OpenRouter
// achter de ECHTE callOpenRouter en router (lib/analysis/openrouter-client.ts, llm-router.ts): de 429-afhandeling, de
// wachtrijmodus en de modelkeuze zijn dus de productiecode. Geen netwerk, geen kosten.
// Draaien: tsx lib/scheduler/__wachtrij_simulatie_test.ts
//
// Wat hij eist (het bouwplan, punt 8):
//   - lopend <= least(plafond, effectief) bij ELKE claim, met de handmatige runs meegeteld; nooit boven het plafond;
//   - geen rij twee keer tegelijk, geen klant twee keer tegelijk, geen dubbele afronding;
//   - een budgetstop per bureau: daarna geen claim meer voor dat bureau en wel voor de andere, en besteed + gereserveerd
//     blijft onder zijn plafond;
//   - een 429-golf om 03:30: effectief halveert en herstelt, per niveau precies één model in de log (nooit de terugval), en
//     elke afgeronde analyse deed al zijn stappen;
//   - een werker die na 300 s sterft: met het afrondingsteken afgerond zonder tweede run, zonder één herkansing; een te
//     late afronding met een oud token verandert niets;
//   - elke start op of na venster_van, elk einde op of vóór venster_tot;
//   - gespreid met plafond 8 alles klaar vóór 07:00; ongespreid met plafond 4 een aantoonbare rest, en niets buiten het
//     venster;
//   - een 409 telt niet als poging; het aantal lege werkeraanroepen is begrensd; de portfolio één keer per bureau en cyclus.
//   - en de zelftest: dezelfde claims ZONDER lock overschrijden het plafond, en deze simulatie ziet dat.

import { GeheugenWachtrij } from "./__wachtrij_geheugen";
import { verdeel } from "./wachtrij-verdeler";
import { werkerAanvraag, type WerkerDeps } from "./wachtrij-werker";
import { beoordeelVoorWachtrij, googleMaandRuimte } from "./wachtrij-vullen";
import { googleVenster, vervolgKandidaten, type AnalyseAntwoord, type WachtrijItem } from "./wachtrij-kern";
import { isSopDue } from "./sop-cadence";
import type { DueBeoordeling, DueLezing } from "./due-lezen";
import { callNiveau } from "@/lib/analysis/llm-router";
import { metWachtrijModus, nieuweWachtrijModus, metingVan, isOverbelastFout } from "@/lib/analysis/wachtrij-modus";
import { niveauKeten, leesDatabeleid, type Niveau } from "@/lib/analysis/model-registratie";
import { LIVE_ANALYSE_PER_QUOTUMDAG } from "@/lib/sync/quotum";
import { addDays } from "@/lib/reporting-date";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// ── De nepklok ──────────────────────────────────────────────────────────────

class Klok {
  nu: number;
  private wachtend: Array<{ t: number; seq: number; los: () => void }> = [];
  private seq = 0;
  constructor(start: number) { this.nu = start; }
  slaap = (ms: number): Promise<void> => new Promise((los) => this.op(this.nu + Math.max(0, ms), los));
  op(t: number, los: () => void): void {
    const e = { t, seq: this.seq++, los };
    let lo = 0, hi = this.wachtend.length;
    while (lo < hi) { const m = (lo + hi) >> 1; const w = this.wachtend[m]; if (w.t < t || (w.t === t && w.seq < e.seq)) lo = m + 1; else hi = m; }
    this.wachtend.splice(lo, 0, e);
  }
  async rust(): Promise<void> {
    for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r));
  }
  async draaiTot(eind: number, elkeTik?: () => void): Promise<void> {
    await this.rust();
    while (this.wachtend.length > 0 && this.wachtend[0].t <= eind) {
      const e = this.wachtend.shift()!;
      this.nu = Math.max(this.nu, e.t);
      e.los();
      await this.rust();
      elkeTik?.();
    }
    this.nu = eind;
  }
}

function prng(zaad: number): () => number {
  let a = zaad >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ── De wereld ───────────────────────────────────────────────────────────────

interface Klant { id: string; agency: string; tz: string; cadans: "weekly" | "biweekly" | "monthly"; lastRunDate: string }

interface Scenario {
  naam: string;
  vandaag: string;
  start: number;
  eind: number;
  plafond: number;
  klanten: Klant[];
  /** Ruimte per bureau (euro), of null (geen plafond). */
  plafondPerBureau: Record<string, number | null>;
  golf?: { van: number; tot: number };
  handmatig?: { van: number; tot: number };
  /** Werkers die na 300 s sterven: per klant-id, met of zonder afrondingsteken. */
  sterft?: Map<string, "met_full" | "zonder_full">;
  /** Klanten waarvan de eerste poging een 409 (data niet compleet) geeft. */
  dataLaat?: Set<string>;
  zonderLock?: boolean;
  portfolio?: boolean;
  zaad: number;
}

interface Uitslag {
  db: GeheugenWachtrij;
  overschrijdingen: string[];
  dubbelTegelijk: string[];
  buitenVenster: string[];
  starts: Array<{ id: string; klant: string; t: number; van: number; tot: number }>;
  runsPerItem: Map<string, number>;
  geslaagdPerItem: Map<string, number>;
  stappenFout: string[];
  modellen: Map<Niveau, Set<string>>;
  minEffectief: number;
  eindEffectief: number;
  werkerAanroepen: number;
  legeAanroepen: number;
  afrondingen: number;
  ticks: number;
  besteed: Map<string, number>;
  budgetSchending: string[];
  claimsPerBureauNaStop: Map<string, number>;
  laatsteEinde: Map<string, number>;
  ouderTokenGeweigerd: boolean | null;
  dubbelVoorTokentest: number;
  /** Hoeveel maandrijen ooit met reden spreiding wachtten. */
  spreidingGezien: number;
  pogingenNa409: Map<string, number>;
  portfolioRuns: Map<string, number>;
}

const NIVEAUS: Niveau[] = ["licht", "midden", "zwaar"];
const STAPPEN: Record<string, Niveau[]> = {
  monthly: ["midden", "midden", "licht", "midden", "zwaar", "midden", "licht", "zwaar"],
  biweekly: ["midden", "licht", "midden", "zwaar", "midden", "licht"],
  weekly: ["midden", "licht", "midden", "zwaar"],
  synthese: ["zwaar"],
  portfolio: ["zwaar"],
};

async function simuleer(sc: Scenario): Promise<Uitslag> {
  const klok = new Klok(sc.start);
  const rnd = prng(sc.zaad);
  const uit: Uitslag = {
    db: null as unknown as GeheugenWachtrij, overschrijdingen: [], dubbelTegelijk: [], buitenVenster: [], starts: [], runsPerItem: new Map(),
    geslaagdPerItem: new Map(), stappenFout: [], modellen: new Map(), minEffectief: sc.plafond, eindEffectief: sc.plafond, werkerAanroepen: 0,
    legeAanroepen: 0, afrondingen: 0, ticks: 0, besteed: new Map(), budgetSchending: [], claimsPerBureauNaStop: new Map(), laatsteEinde: new Map(),
    ouderTokenGeweigerd: null, dubbelVoorTokentest: 0, spreidingGezien: 0, pogingenNa409: new Map(), portfolioRuns: new Map(),
  };
  const afgerondTeken = new Set<string>(); // job_id's waarvan de analyse full schreef
  const db = new GeheugenWachtrij({
    plafond: sc.plafond,
    zonderLock: sc.zonderLock,
    heeftAfronding: (r) => r.job_id !== null && afgerondTeken.has(r.job_id),
    bijClaim: (lopend, grens, item) => {
      if (lopend > grens) uit.overschrijdingen.push(`${new Date(klok.nu).toISOString()} lopend ${lopend} > ${grens}`);
      if (lopend > sc.plafond) uit.overschrijdingen.push(`boven het plafond: ${lopend}`);
      const zelfdeKlant = db.rijenLijst.filter((r) => r.status === "loopt" && r.client_id === item.client_id).length;
      if (zelfdeKlant > 1) uit.dubbelTegelijk.push(`${item.client_id} twee keer tegelijk`);
      uit.starts.push({ id: item.id, klant: item.client_id, t: klok.nu, van: item.venster_van ?? -1, tot: item.venster_tot ?? -1 });
      if (klok.nu < (item.venster_van ?? Infinity)) uit.buitenVenster.push(`${item.id} start voor het venster`);
      const bureau = item.agency_id ?? "geen";
      if (uit.claimsPerBureauNaStop.has(bureau)) uit.claimsPerBureauNaStop.set(bureau, uit.claimsPerBureauNaStop.get(bureau)! + 1);
      // besteed + gereserveerd (de lopende rijen van het bureau) <= plafond
      const p = sc.plafondPerBureau[bureau];
      if (p !== null && p !== undefined) {
        const gereserveerd = db.rijenLijst.filter((r) => r.status === "loopt" && (r.agency_id ?? "geen") === bureau).reduce((s, r) => s + r.reservering_eur, 0);
        if ((uit.besteed.get(bureau) ?? 0) + gereserveerd > p + 1e-9) uit.budgetSchending.push(`${bureau}: ${(uit.besteed.get(bureau) ?? 0).toFixed(2)} + ${gereserveerd.toFixed(2)} > ${p}`);
      }
    },
  });
  uit.db = db;
  const lastRun = new Map(sc.klanten.map((k) => [`${k.id}|${k.cadans}`, k.lastRunDate]));
  const klantVan = new Map(sc.klanten.map((k) => [k.id, k]));
  const lopendeItems = new Set<string>();
  let liveGebruikt = 0;

  // De nep-OpenRouter: elke aanroep kost tijd op de nepklok; in de golf een 429 met Retry-After.
  const echteFetch = globalThis.fetch;
  const stapDuur = new Map<string, number>();
  globalThis.fetch = (async (_url: unknown, init?: { body?: unknown }) => {
    const body = JSON.parse(String(init?.body ?? "{}")) as { model: string; messages: Array<{ content: string }> };
    const [itemId, , niveau] = String(body.messages[1]?.content ?? "").split("|");
    const set = uit.modellen.get(niveau as Niveau) ?? new Set<string>();
    set.add(body.model);
    uit.modellen.set(niveau as Niveau, set);
    await klok.slaap(stapDuur.get(itemId) ?? 30_000);
    if (sc.golf && klok.nu >= sc.golf.van && klok.nu < sc.golf.tot) {
      return new Response(JSON.stringify({ error: { message: "rate limited" } }), { status: 429, headers: { "Retry-After": "20" } });
    }
    return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: "{\"ok\":true}" }, finish_reason: "stop" }], usage: { prompt_tokens: 1000, completion_tokens: 200, total_tokens: 1200, cost: 0.01 } }), { status: 200 });
  }) as typeof fetch;

  const gestorven: Array<{ item: WachtrijItem }> = [];
  const nepAnalyse = async (item: WachtrijItem): Promise<AnalyseAntwoord> => {
    uit.runsPerItem.set(item.id, (uit.runsPerItem.get(item.id) ?? 0) + 1);
    if (lopendeItems.has(item.id)) uit.dubbelTegelijk.push(`${item.id} twee keer tegelijk`);
    lopendeItems.add(item.id);
    try {
      if (item.soort === "monthly" && item.channel === "google_ads") liveGebruikt += 1;
      if (sc.dataLaat?.has(item.client_id) && (uit.pogingenNa409.get(item.client_id) ?? -1) < 0) {
        uit.pogingenNa409.set(item.client_id, 0);
        await klok.slaap(20_000);
        return { soort: "antwoord", status: 409, data: { uitgesteld: true, error: "nog niet compleet" } };
      }
      const sterf = sc.sterft?.get(item.client_id);
      if (sterf && (uit.runsPerItem.get(item.id) ?? 0) === 1) {
        await klok.slaap(300_000);
        if (sterf === "met_full") afgerondTeken.add(item.job_id ?? "");
        gestorven.push({ item: { ...item } });
        lopendeItems.delete(item.id);
        await new Promise(() => {}); // de werker sterft: nooit een uitkomst
      }
      const soort = item.soort;
      const r = rnd();
      const duurS = soort === "monthly" ? (r < 0.7 ? 292 + rnd() * 108 : 400 + rnd() * 200)
        : soort === "biweekly" ? 250 + rnd() * 250 : soort === "weekly" ? 120 + rnd() * 180 : 120;
      const stappen = STAPPEN[soort];
      stapDuur.set(item.id, (duurS * 1000) / stappen.length);
      const modus = nieuweWachtrijModus({ slaap: klok.slaap });
      let gedaan = 0;
      try {
        await metWachtrijModus(modus, async () => {
          for (const [i, niveau] of stappen.entries()) {
            await callNiveau(niveau, { apiKey: "nep", systemPrompt: "sim", userMessage: `${item.id}|${i}|${niveau}`, label: `sim-${soort}-${i}` });
            gedaan += 1;
          }
        });
      } catch (e) {
        if (isOverbelastFout(e) || /OpenRouter 429/.test(String((e as Error)?.message))) return { soort: "antwoord", status: 503, data: { code: "rate_limit" } };
        return { soort: "antwoord", status: 500, data: { error: String(e) } };
      }
      if (gedaan !== stappen.length) uit.stappenFout.push(`${item.id}: ${gedaan} van ${stappen.length}`);
      const kosten = soort === "monthly" ? 0.37 + rnd() * 0.19 : 0.1 + rnd() * 0.06;
      const bureau = item.agency_id ?? "geen";
      uit.besteed.set(bureau, (uit.besteed.get(bureau) ?? 0) + kosten);
      if (soort === "portfolio") uit.portfolioRuns.set(item.client_id, (uit.portfolioRuns.get(item.client_id) ?? 0) + 1);
      if (soort !== "synthese" && soort !== "portfolio") lastRun.set(`${item.client_id}|${soort}`, sc.vandaag);
      uit.geslaagdPerItem.set(item.id, (uit.geslaagdPerItem.get(item.id) ?? 0) + 1);
      afgerondTeken.add(item.job_id ?? "");
      uit.laatsteEinde.set(item.id, klok.nu);
      if (klok.nu > (item.venster_tot ?? -Infinity)) uit.buitenVenster.push(`${item.id} eindigt na het venster`);
      if (uit.pogingenNa409.has(item.client_id)) uit.pogingenNa409.set(item.client_id, item.pogingen_nacht);
      return { soort: "antwoord", status: 200, data: { analysisDate: sc.vandaag, meting: metingVan(modus) } };
    } finally {
      lopendeItems.delete(item.id);
    }
  };

  const werkerDeps = (): WerkerDeps => ({
    db, nu: () => klok.nu, werker: "sim", vlagAan: () => true,
    nogDue: async (item) => item.soort === "synthese" || item.soort === "portfolio" || isSopDue(item.soort, lastRun.get(`${item.client_id}|${item.soort}`) ?? null, new Date(klok.nu)),
    voerUit: (item) => nepAnalyse(item),
    opvolger: async () => { void startWerker(); },
    log: () => {},
  });
  async function startWerker(): Promise<void> {
    uit.werkerAanroepen += 1;
    const a = await werkerAanvraag(werkerDeps());
    if (a.status === 204) { uit.legeAanroepen += 1; return; }
    if (a.status === 202) void a.verwerk().then((r) => { if (r.uitkomst.status === "afgerond") uit.afrondingen += 1; });
  }

  const lezing = (): DueLezing => {
    const beoordelingen: DueBeoordeling[] = [];
    for (const k of sc.klanten) {
      const laatste = lastRun.get(`${k.id}|${k.cadans}`) ?? null;
      const due = isSopDue(k.cadans, laatste, new Date(klok.nu));
      const v = googleVenster(klok.nu, k.tz);
      const inVenster = klok.nu >= v.van && klok.nu < v.tot;
      beoordelingen.push({ clientId: k.id, channel: "google_ads", cadence: k.cadans, status: !due ? "not_due" : inVenster ? "due" : "buiten_venster", lastRunDate: laatste });
    }
    return {
      klanten: sc.klanten.map((k) => k.id), agencyVan: new Map(sc.klanten.map((k) => [k.id, k.agency])),
      kanalenVan: new Map(sc.klanten.map((k) => [k.id, ["google" as const]])), tijdzoneVan: new Map(sc.klanten.map((k) => [k.id, k.tz])), beoordelingen,
    };
  };
  const verdelerDeps = {
    db, nu: () => klok.nu,
    beoordeel: async (rijen: readonly WachtrijItem[]) => beoordeelVoorWachtrij(lezing(), rijen, { nuMs: klok.nu, vandaag: sc.vandaag, liveGebruikt, p95: () => null }),
    vervolg: sc.portfolio ? (rijen: readonly WachtrijItem[]) => vervolgKandidaten(rijen, klok.nu, { tijdzoneVan: (c: string) => klantVan.get(c)?.tz ?? null, p95: () => null }) : undefined,
    leesBudget: async () => ({
      gelezen_op: klok.nu,
      bureaus: Object.fromEntries(Object.entries(sc.plafondPerBureau).map(([b, p]) => [b, p === null ? null : Math.max(0, p - (uit.besteed.get(b) ?? 0))])),
      sleutel_over_usd: null,
      zonder_grens: true,
    }),
    startWerker,
  };

  // De verdelertikken: :05, :20, :35 en :50, telkens TWEE tegelijk (overlappende cronvuren).
  for (let t = sc.start + 5 * 60_000; t < sc.eind; t += 15 * 60_000) {
    klok.op(t, () => {
      uit.ticks += 2;
      void Promise.all([verdeel(verdelerDeps), verdeel(verdelerDeps)]);
    });
  }
  // Handmatige run (de knop) telt mee.
  if (sc.handmatig) {
    klok.op(sc.handmatig.van, () => { db.handmatig = 1; });
    klok.op(sc.handmatig.tot, () => { db.handmatig = 0; });
  }
  // Na de budgetstop van een bureau: claims tellen.
  for (const [b, p] of Object.entries(sc.plafondPerBureau)) {
    if (p === null) continue;
    void b;
  }

  const spreiding = new Set<string>();
  try {
    await klok.draaiTot(sc.eind, () => {
      uit.minEffectief = Math.min(uit.minEffectief, db.cap.effectief);
      for (const r of db.rijenLijst) if (r.reden === "spreiding") spreiding.add(r.id);
      for (const [b, p] of Object.entries(sc.plafondPerBureau)) {
        if (p === null || uit.claimsPerBureauNaStop.has(b)) continue;
        // "Stop": er past geen maandrun meer in de ruimte min wat loopt.
        const gereserveerd = db.rijenLijst.filter((r) => r.status === "loopt" && r.agency_id === b).reduce((s, r) => s + r.reservering_eur, 0);
        if (p - (uit.besteed.get(b) ?? 0) - gereserveerd < 0.85 && gereserveerd === 0) uit.claimsPerBureauNaStop.set(b, 0);
      }
    });
    uit.dubbelVoorTokentest = db.dubbeleAfrondingen;
    // Een te late afronding met een oud token: de werker die stierf, komt alsnog terug.
    if (gestorven.length > 0) {
      const g = gestorven[0].item;
      const nu = db.rijenLijst.find((r) => r.id === g.id)!;
      const voor = JSON.stringify(nu);
      const ok = await db.rondAf(g.id, g.claim_token ?? "", { status: "afgerond", niet_voor: null, pogingen_nacht: 0, storingen_nacht: 0, nachten_mislukt: 0, code: null, fout: null, reden: null, overbelast: false, budget: null, meting: null }, klok.nu);
      uit.ouderTokenGeweigerd = !ok && JSON.stringify(db.rijenLijst.find((r) => r.id === g.id)) === voor;
    }
  } finally {
    globalThis.fetch = echteFetch;
  }
  uit.eindEffectief = db.cap.effectief;
  uit.spreidingGezien = spreiding.size;
  return uit;
}

// ── De wereld bouwen ────────────────────────────────────────────────────────

function wereld(o: { monthly: number; weekly: number; biweekly: number; la: number; bureaus: string[] }): Klant[] {
  const k: Klant[] = [];
  const bureau = (i: number) => o.bureaus[i % o.bureaus.length];
  for (let i = 0; i < o.monthly; i++) k.push({ id: `gads-${String(5_000_000_000 + i * 7_919)}-ams`, agency: bureau(i), tz: "Europe/Amsterdam", cadans: "monthly", lastRunDate: "2027-01-03" });
  for (let i = 0; i < o.weekly; i++) k.push({ id: `gads-${String(6_000_000_000 + i * 104_729)}-wk`, agency: bureau(i), tz: "Europe/Amsterdam", cadans: "weekly", lastRunDate: "2027-01-25" });
  for (let i = 0; i < o.biweekly; i++) k.push({ id: `gads-${String(7_000_000_000 + i * 15_485_863)}-bw`, agency: bureau(i), tz: "Europe/Amsterdam", cadans: "biweekly", lastRunDate: "2027-01-18" });
  for (let i = 0; i < o.la; i++) k.push({ id: `gads-${String(8_000_000_000 + i * 32_452_843)}-la`, agency: bureau(i), tz: "America/Los_Angeles", cadans: "monthly", lastRunDate: "2027-01-03" });
  return k;
}

const ams = (dag: string, uur: string) => Date.parse(`${dag}T${uur}:00+01:00`);

async function main(): Promise<void> {
  process.env.LLM_BASE_URL = "https://openrouter.ai/api/v1";
  const beleid = leesDatabeleid().beleid;
  const hoofdModel = (n: Niveau) => niveauKeten(n, beleid)[0].model;

  // ── A: gespreid (de 1e), plafond 8, met golf, knop-run, gestorven werkers, 409 en een bureau met een krap budget ──
  {
    const klanten = wereld({ monthly: 150, weekly: 22, biweekly: 11, la: 10, bureaus: ["bureau-a", "bureau-b", "bureau-c"] });
    // Het krappe bureau: 4 maandklanten die op de 1e mogen, met ruimte voor drie runs.
    const krap: Klant[] = Array.from({ length: 4 }, (_, i) => ({ id: `gads-${9_000_000_001 + i}-krap`, agency: "bureau-krap", tz: "Europe/Amsterdam", cadans: "monthly" as const, lastRunDate: "2027-01-03" }))
      .filter(() => true);
    const sterft = new Map<string, "met_full" | "zonder_full">();
    // Twee klanten die op de 1e mogen (spreidDag 1), voor de gestorven werkers en de 409.
    const opDeEerste = klanten.filter((k) => k.cadans === "weekly");
    sterft.set(opDeEerste[0].id, "met_full");
    sterft.set(opDeEerste[1].id, "zonder_full");
    const sc: Scenario = {
      naam: "gespreid", vandaag: "2027-02-01", start: ams("2027-02-01", "00:30"), eind: Date.parse("2027-02-01T16:00:00Z"), plafond: 8,
      klanten: [...klanten, ...krap.map((k) => ({ ...k, id: k.id }))],
      plafondPerBureau: { "bureau-a": null, "bureau-b": null, "bureau-c": null, "bureau-krap": 1.5 },
      golf: { van: ams("2027-02-01", "03:30"), tot: ams("2027-02-01", "03:36") },
      handmatig: { van: ams("2027-02-01", "03:00"), tot: ams("2027-02-01", "03:25") },
      sterft, dataLaat: new Set([opDeEerste[2].id]), zaad: 42,
    };
    // De krappe klanten moeten op de 1e mogen: kies ids met spreidDag 1.
    const { spreidDag } = await import("./spreiding");
    let teller = 0;
    sc.klanten = sc.klanten.map((k) => {
      if (k.agency !== "bureau-krap") return k;
      let id = k.id;
      while (spreidDag(id) !== 1) id = `gads-${9_100_000_000 + teller++}-krap`;
      teller++;
      return { ...k, id };
    });
    const u = await simuleer(sc);
    const { db } = u;
    const rij = (pred: (r: WachtrijItem) => boolean) => db.rijenLijst.filter(pred);

    check("A: nooit boven least(plafond, effectief), handmatige run meegeteld", u.overschrijdingen.length === 0, u.overschrijdingen.slice(0, 3).join("; "));
    check("A: geen rij of klant twee keer tegelijk", u.dubbelTegelijk.length === 0, u.dubbelTegelijk.slice(0, 3).join("; "));
    check("A: geen dubbele afronding", u.dubbelVoorTokentest === 0 && [...u.geslaagdPerItem.values()].every((n) => n === 1), String(u.dubbelVoorTokentest));
    check("A: elke start in het venster en elk einde vóór venster_tot", u.buitenVenster.length === 0, u.buitenVenster.slice(0, 3).join("; "));
    check("A: elke start valt binnen [van, tot - 630 s]", u.starts.every((s) => s.t >= s.van && s.t + 630_000 <= s.tot));
    check("A: elke afgeronde analyse deed al zijn stappen", u.stappenFout.length === 0, u.stappenFout.slice(0, 3).join("; "));
    for (const n of NIVEAUS) {
      const m = u.modellen.get(n);
      if (!m) continue;
      check(`A: niveau ${n}: precies één model, het hoofdmodel (nooit de terugval)`, m.size === 1 && m.has(hoofdModel(n)), `${m.size} modellen`);
    }
    check("A: de golf halveerde de rem", u.minEffectief <= 4, String(u.minEffectief));
    check("A: en hij herstelde daarna", u.eindEffectief > u.minEffectief, `${u.minEffectief} -> ${u.eindEffectief}`);

    // Gespreid, plafond 8: alles wat op de 1e mocht (en niet aan het krappe budget hing) klaar vóór 07:00 lokaal.
    const nietKrap = rij((r) => r.agency_id !== "bureau-krap" && r.status !== "wacht" && r.channel === "google_ads");
    const amsKlaar = nietKrap.filter((r) => !r.client_id.endsWith("-la"));
    const zeven = ams("2027-02-01", "07:00");
    check("A: alles wat in de rij kwam (Amsterdam) is afgerond", amsKlaar.every((r) => r.status === "afgerond"), amsKlaar.filter((r) => r.status !== "afgerond").map((r) => `${r.client_id}:${r.status}:${r.reden}`).slice(0, 5).join(", "));
    check("A: en vóór 07:00", amsKlaar.every((r) => (u.laatsteEinde.get(r.id) ?? 0) <= zeven || r.reden === "afgerond_na_lease"));
    const laKlaar = nietKrap.filter((r) => r.client_id.endsWith("-la"));
    check("A: Los Angeles in zijn eigen venster klaar", laKlaar.length > 0 && laKlaar.every((r) => r.status === "afgerond"), laKlaar.map((r) => r.status).join(","));
    check("A: de spreiding hield ongeveer twee derde van de maandklanten tegen", u.spreidingGezien >= 80, String(u.spreidingGezien));
    check("A: er liep echt iets parallel (8 tegelijk)", db.rijenLijst.some((r) => (r.meting?.gelijktijdig_bij_start ?? 0) >= 8));

    // Budgetstop per bureau.
    const krapRijen = rij((r) => r.agency_id === "bureau-krap");
    const krapAf = krapRijen.filter((r) => r.status === "afgerond").length;
    check("A: het krappe bureau stopt (niet alle vier)", krapAf >= 1 && krapAf < 4, `${krapAf} afgerond`);
    check("A: besteed + gereserveerd bleef onder zijn plafond", u.budgetSchending.length === 0 && (u.besteed.get("bureau-krap") ?? 0) <= 1.5, u.budgetSchending.join("; "));
    check("A: na de stop geen claim meer voor dat bureau", (u.claimsPerBureauNaStop.get("bureau-krap") ?? 0) === 0);
    check("A: de andere bureaus gingen door", rij((r) => r.agency_id === "bureau-b" && r.status === "afgerond").length > 10);

    // Gestorven werkers.
    const metFull = rij((r) => r.client_id === sterft.keys().next().value)[0];
    check("A: gestorven met full: afgerond zonder tweede run", metFull?.status === "afgerond" && u.runsPerItem.get(metFull.id) === 1, `${metFull?.status} ${u.runsPerItem.get(metFull?.id ?? "")}`);
    const zonderFull = rij((r) => r.client_id === [...sterft.keys()][1])[0];
    check("A: gestorven zonder full: één herkansing, daarna afgerond", zonderFull?.status === "afgerond" && u.runsPerItem.get(zonderFull.id) === 2 && zonderFull.pogingen_nacht === 1, `${zonderFull?.status} ${u.runsPerItem.get(zonderFull?.id ?? "")} ${zonderFull?.pogingen_nacht}`);
    check("A: een te late afronding met een oud token verandert niets", u.ouderTokenGeweigerd === true);

    // 409 telt niet als poging.
    const laat = rij((r) => r.client_id === opDeEerste[2].id)[0];
    check("A: 409 (data) telt niet als poging, daarna afgerond", laat?.status === "afgerond" && laat.pogingen_nacht === 0, `${laat?.status} ${laat?.pogingen_nacht}`);

    // Werkeraanroepen begrensd: elke lege aanroep komt van een opvolger of een tik.
    check("A: lege werkeraanroepen begrensd (hoogstens afrondingen + tikken x plafond)", u.legeAanroepen <= u.afrondingen + u.ticks * sc.plafond, `${u.legeAanroepen} leeg, ${u.afrondingen} afgerond, ${u.ticks} tikken`);
    console.log(`  A: ${u.afrondingen} afgerond, ${u.werkerAanroepen} werkeraanroepen (${u.legeAanroepen} leeg), effectief ${u.minEffectief}..${u.eindEffectief}`);
  }

  // ── B: ongespreid (de 4e: iedereen mag), plafond 4: een rest blijft liggen, niets buiten het venster ──
  {
    const klanten = wereld({ monthly: 150, weekly: 22, biweekly: 11, la: 0, bureaus: ["bureau-a", "bureau-b"] });
    const u = await simuleer({
      naam: "ongespreid", vandaag: "2027-02-04", start: ams("2027-02-04", "00:30"), eind: ams("2027-02-04", "09:00"), plafond: 4,
      klanten, plafondPerBureau: { "bureau-a": null, "bureau-b": null }, zaad: 7,
    });
    const af = u.db.rijenLijst.filter((r) => r.status === "afgerond").length;
    const rest = u.db.rijenLijst.filter((r) => r.status !== "afgerond").length;
    check("B: nooit boven het plafond", u.overschrijdingen.length === 0, u.overschrijdingen.slice(0, 2).join("; "));
    check("B: een aantoonbare rest bleef liggen", rest > 0, `${af} afgerond, ${rest} niet`);
    check("B: niets buiten het venster", u.buitenVenster.length === 0 && u.starts.every((s) => s.t + 630_000 <= s.tot), u.buitenVenster.slice(0, 2).join("; "));
    check("B: na het venster staat de rest op wacht (buiten_venster), niet op loopt", u.db.rijenLijst.every((r) => r.status !== "loopt"));
    console.log(`  B: ${af} afgerond, ${rest} niet (plafond 4, ongespreid)`);
  }

  // ── C: portfolio één keer per bureau en cyclus ──
  {
    const klanten: Klant[] = [];
    for (const b of ["bureau-p", "bureau-q"]) for (let i = 0; i < 3; i++) klanten.push({ id: `gads-${b}-${i}`, agency: b, tz: "Europe/Amsterdam", cadans: "monthly", lastRunDate: "2027-01-03" });
    const u = await simuleer({
      naam: "portfolio", vandaag: "2027-02-04", start: ams("2027-02-04", "00:30"), eind: ams("2027-02-04", "08:00"), plafond: 8,
      klanten, plafondPerBureau: { "bureau-p": null, "bureau-q": null }, portfolio: true, zaad: 3,
    });
    check("C: één portfolio per bureau", u.portfolioRuns.get("bureau:bureau-p") === 1 && u.portfolioRuns.get("bureau:bureau-q") === 1, JSON.stringify([...u.portfolioRuns]));
    check("C: precies twee portfolio-rijen", u.db.rijenLijst.filter((r) => r.soort === "portfolio").length === 2);
  }

  // ── D: de zelftest: zonder lock overschrijden twee gelijktijdige claims het plafond, en de simulatie ziet het ──
  {
    const klanten = wereld({ monthly: 0, weekly: 40, biweekly: 0, la: 0, bureaus: ["bureau-a"] });
    const u = await simuleer({
      naam: "zonder lock", vandaag: "2027-02-04", start: ams("2027-02-04", "02:50"), eind: ams("2027-02-04", "04:00"), plafond: 3,
      klanten, plafondPerBureau: { "bureau-a": null }, zonderLock: true, zaad: 11,
    });
    check("D (zelftest): zonder lock vindt de simulatie de overschrijding", u.overschrijdingen.length > 0, "geen overschrijding gezien: dan zei 'nooit boven het plafond' niets");
  }

  // ── E: tegenvoorbeeld 6: de 101e (of 201e) Google-maandrun zonder live-ruimte ──
  {
    const rijen: WachtrijItem[] = [];
    check("E: live-ruimte op: geen Google-maandrij in de rij", googleMaandRuimte(rijen, LIVE_ANALYSE_PER_QUOTUMDAG) === 0);
    const k = (i: number): DueBeoordeling => ({ clientId: `gads-live-${i}`, channel: "google_ads", cadence: "monthly", status: "due", lastRunDate: "2027-01-03" });
    const lez: DueLezing = { klanten: [], agencyVan: new Map(), kanalenVan: new Map(), tijdzoneVan: new Map(), beoordelingen: [k(1), k(2), k(3)] };
    const b = beoordeelVoorWachtrij(lez, rijen, { nuMs: ams("2027-02-04", "03:10"), vandaag: "2027-02-04", liveGebruikt: LIVE_ANALYSE_PER_QUOTUMDAG - 2, p95: () => null });
    check("E: nog ruimte voor twee: de derde wacht met google_live", b.kandidaten.filter((x) => x.gereed).length === 2 && b.kandidaten.filter((x) => x.reden === "google_live").length === 1);
    const onleesbaar = beoordeelVoorWachtrij(lez, rijen, { nuMs: ams("2027-02-04", "03:10"), vandaag: "2027-02-04", liveGebruikt: null, p95: () => null });
    check("E: teller onleesbaar: geen Google-maandrij in de rij (dicht bij twijfel)", onleesbaar.kandidaten.every((x) => !x.gereed));
  }
  void addDays;
}

main().then(() => {
  console.log(`wachtrij-simulatie: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => {
  console.error(e);
  process.exit(1);
});
