// Test: de werker van de analysewachtrij (lib/scheduler/wachtrij-werker.ts, app/api/cron/sop-werker/route.ts).
// Draaien: tsx lib/scheduler/__sop_werker_test.ts

import { readFileSync } from "node:fs";
import { GeheugenWachtrij } from "./__wachtrij_geheugen";
import { werkerAanvraag, type WerkerDeps } from "./wachtrij-werker";
import type { AnalyseAntwoord, WachtrijItem } from "./wachtrij-kern";
import type { WachtrijDb } from "./wachtrij-db";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const T = Date.parse("2027-02-01T02:10:00Z");

function dbMetRij(o: Partial<WachtrijItem> = {}): GeheugenWachtrij {
  const db = new GeheugenWachtrij({ plafond: 8 });
  db.cap = { ...db.cap, budget: { gelezen_op: T - 1000, bureaus: { "bureau-a": null }, sleutel_over_usd: null, zonder_grens: true } };
  db.rijenLijst.push({
    id: "r1", client_id: "klant-1", agency_id: "bureau-a", soort: "monthly", channel: "google_ads", sop_type: "monthly", afrond_sectie: "full",
    cyclus: "2027-02", status: "rij", reden: null, venster_van: T - 600_000, venster_tot: T + 4 * 3_600_000, niet_voor: null, prioriteit: 50,
    pogingen_nacht: 0, storingen_nacht: 0, nachten_mislukt: 0, claim_token: null, geclaimd_op: null, lease_tot: null, job_id: null,
    reservering_eur: 0.85, reservering_usd: 0.92, laatste_code: null, laatste_fout: null, meting: null, created_at: 1, updated_at: 1, ...o,
  });
  return db;
}

function deps(db: WachtrijDb, antwoord: AnalyseAntwoord, tel: { uitgevoerd: number; opvolgers: number; vervolg: number; overbelast: string[]; budget: Array<string | null> }): WerkerDeps {
  const echt = db;
  const omhulsel: WachtrijDb = {
    ...echt,
    beschikbaarheid: () => echt.beschikbaarheid(),
    claim: (w, n) => echt.claim(w, n),
    rondAf: (i, t, a, n) => echt.rondAf(i, t, a, n),
    meldOverbelasting: async (b, n) => { tel.overbelast.push(b); await echt.meldOverbelasting(b, n); },
    meldBudget: async (t, r, a) => { tel.budget.push(a); await echt.meldBudget(t, r, a); },
    zetBudget: (b) => echt.zetBudget(b), capaciteit: () => echt.capaciteit(), rijen: (n) => echt.rijen(n), schrijf: (a) => echt.schrijf(a),
    neemVulmoment: (n) => echt.neemVulmoment(n), handmatigLopend: (n) => echt.handmatigLopend(n),
  };
  return {
    db: omhulsel, nu: () => T, werker: "test", vlagAan: () => true,
    nogDue: async () => true,
    voerUit: async () => { tel.uitgevoerd += 1; return antwoord; },
    vervolg: async () => { tel.vervolg += 1; },
    opvolger: async () => { tel.opvolgers += 1; },
    log: () => {},
  };
}
const nieuweTel = () => ({ uitgevoerd: 0, opvolgers: 0, vervolg: 0, overbelast: [] as string[], budget: [] as Array<string | null> });

async function main(): Promise<void> {
  // 503 zonder migratie 145.
  {
    const db = dbMetRij();
    db.stand = "nee";
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 200, data: {} }, tel));
    check("zonder 145: 503 wachtrij_niet_beschikbaar", a.status === 503 && a.body.error === "wachtrij_niet_beschikbaar");
    check("zonder 145: geen analyse en geen claim", tel.uitgevoerd === 0 && db.claims === 0);
    db.stand = "fout";
    const f = await werkerAanvraag(deps(db, { soort: "antwoord", status: 200, data: {} }, tel));
    check("145 niet te lezen: ook 503, geen claim", f.status === 503 && db.claims === 0);
  }
  // Vlag uit: geen claim, ook niet als opvolger van een keten die nog liep (review 19 december 2026).
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const d = deps(db, { soort: "antwoord", status: 200, data: {} }, tel);
    d.vlagAan = () => false;
    const a = await werkerAanvraag(d);
    check("vlag uit: 204 vlag_uit", a.status === 204 && a.reden === "vlag_uit");
    check("vlag uit: nul claims, rij blijft in de rij", db.claims === 0 && db.rijenLijst[0].status === "rij");
    const zonderDeps = deps(db, { soort: "antwoord", status: 200, data: {} }, tel);
    delete zonderDeps.vlagAan;
    const env = process.env.ANALYSE_WACHTRIJ;
    delete process.env.ANALYSE_WACHTRIJ;
    const b = await werkerAanvraag(zonderDeps);
    if (env !== undefined) process.env.ANALYSE_WACHTRIJ = env;
    check("zonder vlagAan: de omgeving (leeg = uit), nul claims", b.status === 204 && db.claims === 0);
  }
  // 204 zonder iets te claimen.
  {
    const db = dbMetRij({ status: "afgerond" });
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 200, data: {} }, tel));
    check("niets te claimen: 204 met reden", a.status === 204 && a.reden.length > 0);
  }
  // 202 vóór de analyse; daarna één opvolger en de vervolgstap.
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 200, data: { analysisDate: "2027-02-01" } }, tel));
    check("claim: 202", a.status === 202);
    check("202 komt vóór de analyse (die draait pas in after())", tel.uitgevoerd === 0 && db.rijenLijst[0].status === "loopt");
    if (a.status === 202) {
      check("het antwoord noemt het job-id van de claim", a.body.job_id !== null && a.body.job_id === db.rijenLijst[0].job_id);
      const r = await a.verwerk();
      check("daarna: afgerond", db.rijenLijst[0].status === "afgerond" && r.afgerond);
      check("precies één opvolger", tel.opvolgers === 1 && r.opvolger);
      check("de vervolgstap zonder model draaide", tel.vervolg === 1);
    }
  }
  // Overbelasting: rem melden, geen opvolger.
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 503, data: { code: "rate_limit" } }, tel));
    if (a.status === 202) await a.verwerk();
    check("rate_limit: rem gemeld", tel.overbelast.length === 1 && db.cap.effectief === 4);
    check("rate_limit: GEEN opvolger", tel.opvolgers === 0);
    check("rate_limit: terug in de rij, geen poging", db.rijenLijst[0].status === "rij" && db.rijenLijst[0].pogingen_nacht === 0 && db.rijenLijst[0].storingen_nacht === 1);
  }
  // Budget van het bureau: dicht voor dat bureau, geen opvolger.
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 429, data: { code: "ai_budget", bron: "plafond" } }, tel));
    if (a.status === 202) await a.verwerk();
    check("plafond van het bureau: budget dicht voor dat bureau", tel.budget.length === 1 && tel.budget[0] === "bureau-a" && db.cap.budget?.bureaus["bureau-a"] === 0);
    check("plafond: geen opvolger, rij wacht", tel.opvolgers === 0 && db.rijenLijst[0].status === "wacht");
  }
  // Tegoed of sleutel op: platformbreed dicht.
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 402, data: { code: "ai_budget" } }, tel));
    if (a.status === 202) await a.verwerk();
    check("tegoed op: platformbreed dicht tot morgen", tel.budget[0] === null && (db.cap.budget_dicht_tot ?? 0) > T);
  }
  // Plafond bij een rij ZONDER bureau: de sleutel "geen", nooit de platformstop verkorten (review 19 december 2026).
  {
    const db = dbMetRij({ agency_id: null });
    db.cap = { ...db.cap, budget: { gelezen_op: T - 1000, bureaus: { geen: 5 }, sleutel_over_usd: null }, budget_dicht_tot: null };
    const tel = nieuweTel();
    const a = await werkerAanvraag(deps(db, { soort: "antwoord", status: 429, data: { code: "ai_budget", bron: "plafond" } }, tel));
    if (a.status === 202) await a.verwerk();
    check("zonder bureau: meldBudget met de sleutel 'geen'", tel.budget[0] === "geen" && db.cap.budget?.bureaus.geen === 0, JSON.stringify(tel.budget));
    check("zonder bureau: geen platformstop", db.cap.budget_dicht_tot === null);
    const morgen = T + 86_400_000;
    await db.meldBudget(morgen, "tegoed", null);
    await db.meldBudget(T, "plafond", null);
    check("een platformstop wordt nooit verkort", db.cap.budget_dicht_tot === morgen);
  }
  // Afronden opnieuw na een verloren antwoord: true, en de werker meldt alsnog (opvolger, vervolg).
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const d = deps(db, { soort: "antwoord", status: 200, data: {} }, tel);
    let eerste = true;
    const echtRondAf = d.db.rondAf;
    d.db = { ...d.db, rondAf: async (i, t, u, n) => {
      const ok = await echtRondAf(i, t, u, n);
      if (eerste) { eerste = false; throw new Error("verbinding verbroken na de schrijfactie"); }
      return ok;
    } };
    const a = await werkerAanvraag(d);
    const r = a.status === 202 ? await a.verwerk() : null;
    check("verloren antwoord: de tweede afronding geeft true", r?.afgerond === true && db.rijenLijst[0].status === "afgerond");
    check("verloren antwoord: opvolger en vervolg gaan niet verloren", tel.opvolgers === 1 && tel.vervolg === 1);
    check("verloren antwoord: geen dubbele afronding geteld", db.dubbeleAfrondingen === 0);
  }
  // Niet meer due (de knop was eerder): afgerond zonder analyse.
  {
    const db = dbMetRij();
    const tel = nieuweTel();
    const d = deps(db, { soort: "antwoord", status: 200, data: {} }, tel);
    d.nogDue = async () => false;
    const a = await werkerAanvraag(d);
    if (a.status === 202) await a.verwerk();
    check("niet meer due: afgerond zonder analyse", db.rijenLijst[0].status === "afgerond" && tel.uitgevoerd === 0 && db.rijenLijst[0].reden === "niet_meer_due");
  }
  // Niet meer due: de rem gaat NIET omhoog (er draaide niets).
  {
    const db = dbMetRij();
    db.cap = { ...db.cap, effectief: 4, afkoelen_tot: null, laatste_verhoging_op: null };
    const tel = nieuweTel();
    const d = deps(db, { soort: "antwoord", status: 200, data: {} }, tel);
    d.nogDue = async () => false;
    const a = await werkerAanvraag(d);
    if (a.status === 202) await a.verwerk();
    check("niet meer due: effectief blijft 4", db.cap.effectief === 4);
  }
  // De route: maxDuration 800, CRON_SECRET, 204 zonder body, after().
  {
    const bron = readFileSync("app/api/cron/sop-werker/route.ts", "utf8");
    check("route: maxDuration 800", /export const maxDuration = 800;/.test(bron));
    check("route: CRON_SECRET verplicht", /Bearer \$\{cronSecret\}/.test(bron));
    check("route: de analyse in after()", /after\(async \(\) => \{\s*await antwoord\.verwerk\(\);/.test(bron));
    check("route: 204 zonder body met de reden in een header", /status: 204, headers: \{ "x-wachtrij-reden"/.test(bron));
    // G8 (privacy, Ontkoppelen): een route van 800 s haalt zelf geen Google-credentials op.
    const zonderCommentaar = (t: string) => t.replace(/^\s*\/\/.*$/gm, "");
    const geenCred = /credentialsVoor|googleToegangVoor|fetchClientContext|syncClient\(|lib\/analysis\/helpers|lib\/second-opinion|kanaal-credentials/;
    check("route: haalt zelf geen Google-credentials op (G8)", !geenCred.test(zonderCommentaar(bron)));
    check("wachtrij-productie: ook niet", !/credentialsVoor|googleToegangVoor|fetchClientContext|syncClient\(/.test(zonderCommentaar(readFileSync("lib/scheduler/wachtrij-productie.ts", "utf8"))));
  }
}

main().then(() => {
  console.log(`sop-werker: ${passed} geslaagd, ${failed} gefaald`);
  process.exit(failed > 0 ? 1 : 0);
}).catch((e) => { console.error(e); process.exit(1); });
