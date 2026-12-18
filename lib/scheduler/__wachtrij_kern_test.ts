// Test: de regels van de analysewachtrij (lib/scheduler/wachtrij-kern.ts), zonder database.
// Draaien: tsx lib/scheduler/__wachtrij_kern_test.ts

import {
  AFKOEL_MS, BUDGET_MAX_OUDERDOM_MS, HALVEER_PAUZE_MS, LEASE_S, MAX_NACHTEN_MISLUKT, START_MARGE_S, UITSTEL_DATA_MS, VERHOOG_INTERVAL_MS,
  beslisUitkomst, cyclusVoor, googleVenster, halveer, kanaalVenster, kiesKandidaat, naVerlopenLease, nieuweCapaciteit, planVulling,
  reserveringVoor, ruimteVoorBureau, verhoogNaAfronding, vervolgKandidaten,
  type Capaciteit, type VulKandidaat, type WachtrijItem,
} from "./wachtrij-kern";
import { LIVE_ANALYSE_OPERATIES_PER_MAANDRUN } from "@/lib/sync/quotum";
import { ZOEKTERMEN_VORIG_JAAR_OPERATIES } from "@/lib/analysis/maand-v3/zoektermen-vorig-jaar";
import { ANALYSE_MAX_DUUR_S } from "./sop-tijdbudget";
import { WERKER_MAX_DUUR_S } from "./wachtrij-werker";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const T = Date.parse("2027-01-01T03:10:00Z"); // 04:10 in Amsterdam (winter)
let n = 0;
function item(o: Partial<WachtrijItem> = {}): WachtrijItem {
  n += 1;
  return {
    id: `r${String(n).padStart(4, "0")}`, client_id: `klant-${n}`, agency_id: "bureau-a", soort: "monthly", channel: "google_ads", sop_type: "monthly",
    afrond_sectie: "full", cyclus: "2027-01", status: "rij", reden: null, venster_van: T - 3_600_000, venster_tot: T + 3 * 3_600_000,
    niet_voor: null, prioriteit: 50, pogingen_nacht: 0, storingen_nacht: 0, nachten_mislukt: 0, claim_token: null, geclaimd_op: null,
    lease_tot: null, job_id: null, reservering_eur: 0.85, reservering_usd: 0.92, laatste_code: null, laatste_fout: null, meting: null,
    created_at: n, updated_at: n, ...o,
  };
}
function cap(o: Partial<Capaciteit> = {}): Capaciteit {
  return { ...nieuweCapaciteit(8), budget: { gelezen_op: T - 60_000, bureaus: { "bureau-a": null, "bureau-b": null }, sleutel_over_usd: null }, ...o };
}
const antwoord = (status: number, data: Record<string, unknown> = {}) => ({ soort: "antwoord" as const, status, data });

// ── Constanten die bij elkaar horen ─────────────────────────────────────────
check("de lease is langer dan de maxDuration van de werker", LEASE_S > WERKER_MAX_DUUR_S);
check("de startmarge dekt de volle analyse", START_MARGE_S >= ANALYSE_MAX_DUUR_S);
check("de live-operaties per maandrun zijn die van de zoektermen van vorig jaar", LIVE_ANALYSE_OPERATIES_PER_MAANDRUN === ZOEKTERMEN_VORIG_JAAR_OPERATIES);

// ── beslisUitkomst: elke tak ─────────────────────────────────────────────────
{
  const i = item();
  const ok = beslisUitkomst(i, antwoord(200, { analysisDate: "2027-01-01" }), T);
  check("2xx: afgerond", ok.status === "afgerond" && !ok.overbelast && ok.budget === null);

  const data = beslisUitkomst(i, antwoord(409, { uitgesteld: true, error: "nog niet compleet" }), T);
  check("409 uitgesteld: terug in de rij, +60 min, GEEN poging", data.status === "rij" && data.niet_voor === T + UITSTEL_DATA_MS && data.pogingen_nacht === 0, JSON.stringify(data));
  const laat = beslisUitkomst(item({ venster_tot: T + 30 * 60_000 }), antwoord(409, { uitgesteld: true }), T);
  check("409 uitgesteld na het venster: uitgesteld naar de volgende nacht, geen poging", laat.status === "uitgesteld" && laat.pogingen_nacht === 0);

  const dekking = beslisUitkomst(i, antwoord(403, { error: "Automatische SOP's staan uit" }), T);
  check("403 dekking: vervallen", dekking.status === "vervallen" && dekking.pogingen_nacht === 0);

  const plafond = beslisUitkomst(i, antwoord(429, { code: "ai_budget", bron: "plafond" }), T);
  check("plafond van het bureau: wacht, budget bureau, geen poging, geen overbelasting",
    plafond.status === "wacht" && plafond.budget === "bureau" && plafond.pogingen_nacht === 0 && !plafond.overbelast, JSON.stringify(plafond));
  const tegoed = beslisUitkomst(i, antwoord(500, { code: "ai_budget" }), T);
  check("tegoed of sleutel op (ai_budget zonder bron): budget platform", tegoed.status === "wacht" && tegoed.budget === "platform");
  const credits = beslisUitkomst(i, antwoord(402, {}), T);
  check("402: budget platform", credits.budget === "platform");

  const rl = beslisUitkomst(i, antwoord(503, { code: "rate_limit" }), T);
  check("rate_limit: terug in de rij +10 min, storing+1, overbelast, geen poging", rl.status === "rij" && rl.storingen_nacht === 1 && rl.overbelast && rl.pogingen_nacht === 0);
  for (const s of [502, 503, 504, 429]) check(`HTTP ${s}: overbelast`, beslisUitkomst(i, antwoord(s, {}), T).overbelast);
  const db = beslisUitkomst(i, antwoord(500, { technisch: "canceling statement due to statement timeout (57014)" }), T);
  check("database-overbelasting (57014): overbelast", db.overbelast && db.pogingen_nacht === 0);
  const pool = beslisUitkomst(i, { soort: "fout", fout: "PGRST003 timeout acquiring connection", timeout: false }, T);
  check("pool vol (PGRST003): overbelast", pool.overbelast);
  const derde = beslisUitkomst(item({ storingen_nacht: 2 }), antwoord(429, {}), T);
  check("na 3 storingen in een nacht: uitgesteld", derde.status === "uitgesteld" && derde.storingen_nacht === 3);

  const eerste = beslisUitkomst(i, { soort: "fout", fout: "gaf binnen 770 s geen antwoord", timeout: true }, T);
  check("time-out, 1e keer: herkansing +15 min, poging 1", eerste.status === "rij" && eerste.pogingen_nacht === 1 && eerste.code === "time_out");
  const tweede = beslisUitkomst(item({ pogingen_nacht: 1 }), antwoord(500, { error: "kapot" }), T);
  check("2e mislukking: uitgesteld, nacht mislukt +1", tweede.status === "uitgesteld" && tweede.nachten_mislukt === 1);
  const opgegeven = beslisUitkomst(item({ pogingen_nacht: 1, nachten_mislukt: MAX_NACHTEN_MISLUKT - 1 }), antwoord(500, {}), T);
  check("3 nachten mislukt: opgegeven", opgegeven.status === "opgegeven");
  const synthese = beslisUitkomst(item({ soort: "synthese" }), antwoord(409, { skipped: true }), T);
  check("synthese 409 (nog niet klaar): vervallen", synthese.status === "vervallen");
}

// ── verlopen lease ──────────────────────────────────────────────────────────
{
  const i = item({ status: "loopt" });
  check("verlopen met afrondingsteken: afgerond, geen poging", naVerlopenLease(i, true, T).status === "afgerond" && naVerlopenLease(i, true, T).pogingen_nacht === 0);
  const z = naVerlopenLease(i, false, T);
  check("verlopen zonder teken: één herkansing", z.status === "rij" && z.pogingen_nacht === 1);
}

// ── AIMD ────────────────────────────────────────────────────────────────────
{
  let c = cap();
  c = halveer(c, "rate_limit", T);
  check("halveren: 8 -> 4", c.effectief === 4 && c.afkoelen_tot === T + AFKOEL_MS);
  const nogEens = halveer(c, "rate_limit", T + HALVEER_PAUZE_MS - 1000);
  check("binnen 2 min niet nog eens halveren", nogEens.effectief === 4);
  const daarna = halveer(c, "rate_limit", T + HALVEER_PAUZE_MS + 1000);
  check("na 2 min wel: 4 -> 2", daarna.effectief === 2);
  let e = halveer(halveer(halveer(cap({ effectief: 1 }), "x", T), "x", T + 10 * 60_000), "x", T + 20 * 60_000);
  check("nooit onder 1", e.effectief === 1);
  check("tijdens afkoelen geen verhoging", verhoogNaAfronding(c, T + 60_000).effectief === 4);
  e = verhoogNaAfronding(c, T + AFKOEL_MS);
  check("na afkoelen +1", e.effectief === 5);
  check("binnen 10 min niet nog eens", verhoogNaAfronding(e, T + AFKOEL_MS + VERHOOG_INTERVAL_MS - 1).effectief === 5);
  check("na 10 min weer +1", verhoogNaAfronding(e, T + AFKOEL_MS + VERHOOG_INTERVAL_MS).effectief === 6);
  check("niet boven het plafond", verhoogNaAfronding(cap(), T).effectief === 8);
}

// ── reserveren en budget ────────────────────────────────────────────────────
{
  const m = reserveringVoor("monthly", null);
  check("de reservering voor monthly dekt de gemeten EUR 0,56 (met de synthese en 1,25)", m.eur >= 0.56 * 1.25, String(m.eur));
  check("een hogere p95 telt", reserveringVoor("monthly", 2).eur >= 2.5);
  check("weekly is goedkoper dan monthly", reserveringVoor("weekly", null).eur < m.eur);
  check("dollar is meer dan euro", m.usd > m.eur);
  check("geen plafond: geen grens", ruimteVoorBureau(null, 100, 3) === null);
  check("plafond 10, besteed 4: 6", ruimteVoorBureau(10, 4, 0) === 6);
  check("onbekende rijen tellen mee (dicht bij twijfel)", (ruimteVoorBureau(10, 4, 50) ?? 99) < 6);
  check("nooit onder 0", ruimteVoorBureau(10, 40, 0) === 0);
}

// ── cyclus en vensters ──────────────────────────────────────────────────────
{
  check("maand: YYYY-MM", cyclusVoor("monthly", { vandaag: "2027-01-02", lastRunDate: "2026-12-01" }) === "2027-01");
  check("weekly: laatste run + 7", cyclusVoor("weekly", { vandaag: "2027-01-10", lastRunDate: "2027-01-01" }) === "2027-01-08");
  check("biweekly: laatste run + 14", cyclusVoor("biweekly", { vandaag: "2027-01-20", lastRunDate: "2027-01-01" }) === "2027-01-15");
  check("nooit gedraaid: eerste", cyclusVoor("weekly", { vandaag: "2027-01-10", lastRunDate: null }) === "eerste");
  check("de weekly-sleutel blijft dezelfde over de nachten", cyclusVoor("weekly", { vandaag: "2027-01-09", lastRunDate: "2027-01-01" }) === cyclusVoor("weekly", { vandaag: "2027-01-11", lastRunDate: "2027-01-01" }));

  const ams = googleVenster(Date.parse("2027-01-15T02:30:00Z"), "Europe/Amsterdam");
  check("Amsterdam winter: 02:00-06:00 UTC", ams.van === Date.parse("2027-01-15T02:00:00Z") && ams.tot === Date.parse("2027-01-15T06:00:00Z"), `${new Date(ams.van).toISOString()} ${new Date(ams.tot).toISOString()}`);
  // Vooruitzetten Amsterdam (28 maart 2027, 02:00 -> 03:00): het venster begint om 03:00 CEST = 01:00 UTC.
  const vooruit = googleVenster(Date.parse("2027-03-28T01:30:00Z"), "Europe/Amsterdam");
  check("Amsterdam vooruitzetten: 01:00-05:00 UTC", vooruit.van === Date.parse("2027-03-28T01:00:00Z") && vooruit.tot === Date.parse("2027-03-28T05:00:00Z"), `${new Date(vooruit.van).toISOString()} ${new Date(vooruit.tot).toISOString()}`);
  // Terugzetten Helsinki (31 oktober 2027, 04:00 EEST -> 03:00 EET): 03:00 komt twee keer; het venster begint bij de eerste.
  const hel = googleVenster(Date.parse("2027-10-31T02:30:00Z"), "Europe/Helsinki");
  check("Helsinki terugzetten: van 00:00 UTC (03:00 EEST) tot 05:00 UTC (07:00 EET), vijf uur", hel.van === Date.parse("2027-10-31T00:00:00Z") && hel.tot === Date.parse("2027-10-31T05:00:00Z"), `${new Date(hel.van).toISOString()} ${new Date(hel.tot).toISOString()}`);
  // Vooruitzetten Helsinki (28 maart 2027, 03:00 -> 04:00): het venster begint om 04:00 EEST = 01:00 UTC en is drie uur.
  const helV = googleVenster(Date.parse("2027-03-28T02:00:00Z"), "Europe/Helsinki");
  check("Helsinki vooruitzetten: drie uur", helV.tot - helV.van === 3 * 3_600_000, `${new Date(helV.van).toISOString()} ${new Date(helV.tot).toISOString()}`);
  const la = googleVenster(Date.parse("2027-03-14T11:00:00Z"), "America/Los_Angeles");
  check("Los Angeles vooruitzetten (14 maart 2027): 03:00 PDT = 10:00 UTC tot 14:00 UTC", la.van === Date.parse("2027-03-14T10:00:00Z") && la.tot === Date.parse("2027-03-14T14:00:00Z"), `${new Date(la.van).toISOString()} ${new Date(la.tot).toISOString()}`);
  const k = kanaalVenster(Date.parse("2027-01-15T09:00:00Z"));
  check("kanalen: 11:00-15:00 UTC", k.van === Date.parse("2027-01-15T11:00:00Z") && k.tot === Date.parse("2027-01-15T15:00:00Z"));
}

// ── kiesKandidaat ───────────────────────────────────────────────────────────
{
  const rijen = Array.from({ length: 10 }, () => item());
  check("pauze bij plafond 0", "weigering" in kiesKandidaat(rijen, cap({ plafond: 0 }), 0, T));
  check("geen budgetstand: niets (dicht bij twijfel)", (kiesKandidaat(rijen, cap({ budget: null }), 0, T) as { weigering?: string }).weigering === "budget_onbekend");
  const oud = cap({ budget: { gelezen_op: T - BUDGET_MAX_OUDERDOM_MS - 1, bureaus: { "bureau-a": null }, sleutel_over_usd: null } });
  check("budgetstand ouder dan 35 min: niets", (kiesKandidaat(rijen, oud, 0, T) as { weigering?: string }).weigering === "budget_onbekend");
  check("budgetstop platform: niets", (kiesKandidaat(rijen, cap({ budget_dicht_tot: T + 1 }), 0, T) as { weigering?: string }).weigering === "budget_dicht");
  // Tegenvoorbeeld 3: een knop-run telt mee.
  const zeven = [...Array.from({ length: 7 }, () => item({ status: "loopt" })), item()];
  check("7 lopend + 1 handmatig = 8: vol", (kiesKandidaat(zeven, cap(), 1, T) as { weigering?: string }).weigering === "plafond_vol");
  check("7 lopend zonder handmatig: er kan er één bij", "item" in kiesKandidaat(zeven, cap(), 0, T));
  check("effectief na halvering telt", (kiesKandidaat(zeven, cap({ effectief: 4 }), 0, T) as { weigering?: string }).weigering === "plafond_vol");
  // Eén klant tegelijk.
  const zelfde = [item({ client_id: "x", status: "loopt" }), item({ client_id: "x", soort: "weekly" })];
  check("geen tweede rij van een klant die al loopt", (kiesKandidaat(zelfde, cap(), 0, T) as { weigering?: string }).weigering === "niets_klaar");
  // Venster: de volle analyse moet passen.
  const krap = [item({ venster_tot: T + (START_MARGE_S - 1) * 1000 })];
  check("past niet meer in het venster: niets", "weigering" in kiesKandidaat(krap, cap(), 0, T));
  check("nog niet begonnen: niets", "weigering" in kiesKandidaat([item({ venster_van: T + 1 })], cap(), 0, T));
  check("niet_voor in de toekomst: niets", "weigering" in kiesKandidaat([item({ niet_voor: T + 1 })], cap(), 0, T));
  // Volgorde: eerst wie het eerst zijn venster verliest.
  const a = item({ venster_tot: T + 2 * 3_600_000 });
  const b = item({ venster_tot: T + 3_600_000 });
  const k = kiesKandidaat([a, b], cap(), 0, T);
  check("eerst het vroegste venstereinde", "item" in k && k.item.id === b.id);
  // Eerlijk tussen bureaus: bureau-a heeft er al een lopen.
  const lopendA = item({ agency_id: "bureau-a", status: "loopt" });
  const vanA = item({ agency_id: "bureau-a" });
  const vanB = item({ agency_id: "bureau-b" });
  const kb = kiesKandidaat([lopendA, vanA, vanB], cap(), 0, T);
  check("eerlijk: het bureau zonder lopende run gaat voor", "item" in kb && kb.item.id === vanB.id);
  // Budget per bureau (tegenvoorbeeld 2: twee werkers van hetzelfde bureau zien niet allebei ruimte).
  const budget = cap({ budget: { gelezen_op: T - 1000, bureaus: { "bureau-a": 1.0, "bureau-b": null }, sleutel_over_usd: null } });
  const r1 = item({ agency_id: "bureau-a" });
  const r2 = item({ agency_id: "bureau-a" });
  const eerst = kiesKandidaat([r1, r2], budget, 0, T);
  check("bureau met ruimte 1,00: de eerste mag (0,85)", "item" in eerst);
  const naClaim = [{ ...r1, status: "loopt" as const, geclaimd_op: T }, r2];
  check("de tweede niet: de reservering van de eerste telt", "weigering" in kiesKandidaat(naClaim, budget, 0, T));
  const afgerondNaMoment = [{ ...r1, status: "afgerond" as const, geclaimd_op: T }, r2];
  check("ook niet als de eerste al klaar is maar na de momentopname geclaimd", "weigering" in kiesKandidaat(afgerondNaMoment, budget, 0, T));
  check("een ander bureau gaat gewoon door", "item" in kiesKandidaat([...naClaim, item({ agency_id: "bureau-b" })], budget, 0, T));
  check("een bureau dat niet in de momentopname staat: niets", "weigering" in kiesKandidaat([item({ agency_id: "bureau-c" })], budget, 0, T));
  const sleutel = cap({ budget: { gelezen_op: T - 1000, bureaus: { "bureau-a": null }, sleutel_over_usd: 2.5 } });
  check("sleutel met 2,50: één run (0,92) plus marge 2 x 0,92 past niet", "weigering" in kiesKandidaat([item()], sleutel, 0, T));
  check("sleutel met 3,00 wel", "item" in kiesKandidaat([item()], cap({ budget: { gelezen_op: T - 1000, bureaus: { "bureau-a": null }, sleutel_over_usd: 3 } }), 0, T));
}

// ── planVulling ─────────────────────────────────────────────────────────────
{
  const kand = (o: Partial<VulKandidaat> = {}): VulKandidaat => ({
    client_id: "k1", agency_id: "bureau-a", soort: "monthly", channel: "google_ads", sop_type: "monthly", afrond_sectie: "full", cyclus: "2027-01",
    gereed: true, reden: null, venster: { van: T - 3_600_000, tot: T + 3 * 3_600_000 }, reservering: { eur: 0.85, usd: 0.92 }, ...o,
  });
  const nieuw = planVulling([], [kand()], T);
  check("nieuw: een rij", nieuw.length === 1 && nieuw[0].soort === "nieuw" && nieuw[0].rij.status === "rij");
  const bestaand = item({ client_id: "k1", status: "rij", venster_van: T - 3_600_000, venster_tot: T + 3 * 3_600_000 });
  check("al in de rij, zelfde nacht: niets", planVulling([bestaand], [kand()], T).length === 0);
  check("lopend: niets", planVulling([{ ...bestaand, status: "loopt" }], [kand()], T).length === 0);
  check("afgerond: niets", planVulling([{ ...bestaand, status: "afgerond" }], [kand()], T).length === 0);
  const uitgesteld = { ...bestaand, status: "uitgesteld" as const, pogingen_nacht: 2, storingen_nacht: 1 };
  check("uitgesteld, zelfde nacht: niets", planVulling([uitgesteld], [kand()], T).length === 0);
  const volgende = planVulling([uitgesteld], [kand({ venster: { van: T + 21 * 3_600_000, tot: T + 25 * 3_600_000 } })], T + 21 * 3_600_000);
  check("uitgesteld, volgende nacht: weer in de rij, tellers van de nacht op 0",
    volgende.length === 1 && volgende[0].soort === "wijzig" && volgende[0].velden.status === "rij" && volgende[0].velden.pogingen_nacht === 0 && volgende[0].velden.storingen_nacht === 0);
  const wacht = planVulling([], [kand({ gereed: false, reden: "spreiding" })], T);
  check("niet gereed: wacht met de reden", wacht[0].soort === "nieuw" && wacht[0].rij.status === "wacht" && wacht[0].rij.reden === "spreiding");
  const reeksen = new Set(["k1|google_ads|monthly"]);
  const verv = planVulling([bestaand], [], T, reeksen);
  check("niet meer due (de knop draaide hem): vervallen", verv.length === 1 && verv[0].soort === "wijzig" && verv[0].velden.status === "vervallen");
  check("een reeks die niet beoordeeld is: niets vervalt", planVulling([bestaand], [], T, new Set()).length === 0);
  // Tegenvoorbeeld (gevonden in de simulatie): de vervolgrijen worden zonder reeksen gepland, en toen vervielen alle maandrijen.
  check("zonder lijst van reeksen (vervolgrijen): niets vervalt", planVulling([bestaand], [], T).length === 0);
  check("elke wijziging noemt de status die hij verwacht", verv[0].soort === "wijzig" && verv[0].van_status === "rij");
}

// ── vervolgrijen ────────────────────────────────────────────────────────────
{
  const g = item({ client_id: "k1", channel: "google_ads", status: "afgerond" });
  const m = item({ client_id: "k1", channel: "meta_ads", sop_type: "meta_monthly", status: "loopt" });
  const o = { tijdzoneVan: () => "Europe/Amsterdam", p95: () => null };
  check("synthese pas als alle maandrijen van de klant klaar zijn", vervolgKandidaten([g, m], T, o).filter((k) => k.soort === "synthese").length === 0);
  const klaar = vervolgKandidaten([g, { ...m, status: "afgerond" }], T, o).filter((k) => k.soort === "synthese");
  check("dan één synthese-rij", klaar.length === 1 && klaar[0].client_id === "k1" && klaar[0].channel === "alle");
  const ander = item({ client_id: "k2", status: "afgerond" });
  const p = vervolgKandidaten([g, { ...m, status: "afgerond" }, ander], T, o).filter((k) => k.soort === "portfolio");
  check("portfolio: één per bureau en cyclus als alles klaar is", p.length === 1 && p[0].client_id === "bureau:bureau-a");
  check("portfolio niet zolang een maandrij loopt", vervolgKandidaten([g, m, ander], T, o).filter((k) => k.soort === "portfolio").length === 0);
}

console.log(`wachtrij-kern: ${passed} geslaagd, ${failed} gefaald`);
if (failed > 0) process.exit(1);
