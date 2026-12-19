// Test: het dagplafond van de live Google-lezingen buiten de syncs (lib/sync/quotum.ts, lib/sync/live-plafond.ts),
// de audit-instellingen van de Second Opinion (lib/google-db/live-uitzondering.ts), "Verbinding testen"
// (lib/tenancy/google-accountlijst.ts) en de rustige fout (lib/google-db/rustige-fout.ts).
// Draaien: tsx lib/google-db/__live_plafond_test.ts
//
// Waarom. Op 10 december 2026 was het dagquotum van Google (2.880 operaties, voor het hele platform) op door
// paginaweergaven, en zag de gebruiker de ruwe 429. Wat er nog live gaat, mag het quotum nooit opmaken: één plafond
// per quotumdag, ruim onder de grens, niets in het venster van de nachtsync, en bij twijfel (teller onleesbaar) niets.

import { liveLezingToegestaan, nietNuWanneer, LIVE_PLAFOND_PER_QUOTUMDAG, LIVE_LEZING_EVENT, LIVE_ANALYSE_EVENT, LIVE_ANALYSE_PER_QUOTUMDAG, quotumDagStart } from "@/lib/sync/quotum";
import { livePool, metLivePlafond, operatiesUitSleutel, tellerSleutel } from "@/lib/sync/live-plafond";
import { leesAuditInstellingen, AUDIT_INSTELLINGEN_OPERATIES, INSTELLING_NIET_OPGEHAALD } from "./live-uitzondering";
import { recordFetchFailure } from "@/lib/api/fetch-failures";
import { lijstDepsOnderPlafond, lijstNietNu, LijstNietNu } from "@/lib/tenancy/google-lijst-plafond";
import { FOUT_ZINNEN, korteTechnischeRegel, rustigFoutLichaam, RUSTIGE_MELDING } from "./rustige-fout";
import { conversieactieUitTabel } from "./conversieacties-uit-db";
import { zoektermenUitDb, tekstLijst, advertentietekstenUitDb, landenMetKostenUitDb } from "./zoektermen-uit-db";
import { GOOGLE_DAGQUOTA, MAX_ONTDEK_OPERATIES_PER_NACHT } from "@/lib/tenancy/google-accountkeuze-tekst";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) passed += 1;
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

// 10 december 2026, 14:00 UTC: ruim na de nachtsync, binnen de quotumdag die om 08:00 UTC begon.
const MIDDAG = Date.UTC(2026, 11, 10, 14, 0);
const OCHTEND = Date.UTC(2026, 11, 10, 8, 30); // de nachtsync loopt
const NACHT = Date.UTC(2026, 11, 10, 3, 0); // vorige quotumdag, ver na de nachtsync van die dag

// ── Een kleine nep-database met alleen wat de teller en de cache doen ────────────────────────────
type Rij = Record<string, unknown>;
class NepDb {
  rijen: Record<string, Rij[]> = { alerts_log: [], second_opinion_runs: [] };
  faalLezen = false;
  private volgnr = 0;
  from(tabel: string) {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const db = this;
    const filters: ((r: Rij) => boolean)[] = [];
    let actie: "select" | "insert" | "delete" | "update" = "select";
    let nieuw: Rij | null = null;
    let patch: Rij | null = null;
    let enkel = false;
    let max = Infinity;
    const q = {
      select() { return q; },
      eq(k: string, v: unknown) { filters.push((r) => r[k] === v); return q; },
      gte(k: string, v: string) { filters.push((r) => String(r[k]) >= v); return q; },
      like(k: string, patroon: string) { const p = patroon.replace(/%$/, ""); filters.push((r) => String(r[k]).startsWith(p)); return q; },
      order() { return q; },
      limit(n: number) { max = n; return q; },
      single() { enkel = true; return q; },
      insert(r: Rij) { actie = "insert"; nieuw = { id: `id${++db.volgnr}`, ...r }; return q; },
      delete() { actie = "delete"; return q; },
      update(p: Rij) { actie = "update"; patch = p; return q; },
      then(ok: (v: unknown) => unknown) {
        const lijst = db.rijen[tabel] ?? (db.rijen[tabel] = []);
        if (actie === "insert") { lijst.push(nieuw!); return Promise.resolve(ok({ data: enkel ? nieuw : [nieuw], error: null })); }
        if (actie === "delete") { db.rijen[tabel] = lijst.filter((r) => !filters.every((f) => f(r))); return Promise.resolve(ok({ data: null, error: null })); }
        if (actie === "update") { for (const r of lijst) if (filters.every((f) => f(r))) Object.assign(r, patch); return Promise.resolve(ok({ data: null, error: null })); }
        if (db.faalLezen) return Promise.resolve(ok({ data: null, error: { message: "verbinding weg" } }));
        return Promise.resolve(ok({ data: lijst.filter((r) => filters.every((f) => f(r))).slice(0, max), error: null }));
      },
    };
    return q;
  }
  gebruikt(): number {
    return this.rijen.alerts_log.filter((r) => r.event_type === LIVE_LEZING_EVENT).reduce((s, r) => s + operatiesUitSleutel(String(r.dedupe_key)), 0);
  }
}

async function main() {
  console.log("1. Het beleid (puur)");
  check("het plafond ligt ruim onder de grens, naast de ontdekking", LIVE_PLAFOND_PER_QUOTUMDAG > 0 && LIVE_PLAFOND_PER_QUOTUMDAG <= GOOGLE_DAGQUOTA * 0.05 && LIVE_PLAFOND_PER_QUOTUMDAG < MAX_ONTDEK_OPERATIES_PER_NACHT);
  check("midden op de dag, onder het plafond: mag", liveLezingToegestaan(MIDDAG, 10, 5).ok);
  const vol = liveLezingToegestaan(MIDDAG, LIVE_PLAFOND_PER_QUOTUMDAG - 2, 5);
  check("boven het plafond: niet", !vol.ok && vol.reden === "plafond");
  check("precies tot het plafond: mag", liveLezingToegestaan(MIDDAG, LIVE_PLAFOND_PER_QUOTUMDAG - 5, 5).ok);
  // Taak 33 (11 december 2026): de nachtsync draait per accounttijdzone, elk uur; er is geen voorrangsvenster meer.
  check("om 08:30 UTC (vroeger het venster van de vaste nachtsync): mag nu, onder het plafond", liveLezingToegestaan(OCHTEND, 0, 1).ok);
  check("om 03:00 UTC: mag", liveLezingToegestaan(NACHT, 0, 1).ok);
  check("boven het plafond 's middags: morgen na 09:00 (de volgende quotumdag)", nietNuWanneer("plafond", MIDDAG) === "morgen na 09:00 (Nederlandse tijd)", nietNuWanneer("plafond", MIDDAG));
  check("de teller leest de operaties terug uit de sleutel", operatiesUitSleutel(tellerSleutel("x", "gads-1", 7)) === 7 && operatiesUitSleutel("onzin") === 0);

  console.log("2. De teller: reserveren, tellen, weigeren");
  {
    const db = new NepDb();
    let aanroepen = 0;
    const lees = async () => { aanroepen++; return "ok"; };
    const a = await metLivePlafond(db as never, { soort: "t", operaties: 60, nuMs: MIDDAG }, lees);
    check("eerste lezing gaat door en telt", a.ok && db.gebruikt() === 60 && aanroepen === 1);
    const b = await metLivePlafond(db as never, { soort: "t", operaties: 60, nuMs: MIDDAG }, lees);
    check("tweede lezing zou over het plafond gaan: geen aanroep, de reservering weer weg", !b.ok && b.reden === "plafond" && aanroepen === 1 && db.gebruikt() === 60, JSON.stringify(b));
    // Een rij van de VORIGE quotumdag telt niet mee.
    db.rijen.alerts_log.push({ id: "oud", event_type: LIVE_LEZING_EVENT, dedupe_key: tellerSleutel("t", null, 90), sent_at: new Date(quotumDagStart(MIDDAG) - 3600_000).toISOString() });
    const c = await metLivePlafond(db as never, { soort: "t", operaties: 30, nuMs: MIDDAG }, lees);
    check("de lezingen van gisteren tellen niet", c.ok && aanroepen === 2);
    const d = await metLivePlafond(db as never, { soort: "lijst", operaties: 2, nuMs: MIDDAG }, async () => ({ n: 5 }), (w) => 1 + w.n);
    check("het echte aantal komt na afloop in de teller (werkelijk)", d.ok && db.gebruikt() - 90 === 96, String(db.gebruikt()));
    const e = await metLivePlafond(db as never, { soort: "t", operaties: 1, nuMs: OCHTEND }, lees);
    check("om 08:30 UTC (vroeger het venster van de nachtsync): gewoon een aanroep, het plafond telt", e.ok && aanroepen === 3);
  }
  {
    const db = new NepDb();
    db.faalLezen = true;
    let aanroepen = 0;
    const f = await metLivePlafond(db as never, { soort: "t", operaties: 1, nuMs: MIDDAG }, async () => { aanroepen++; return 1; });
    check("teller onleesbaar: dicht (geen aanroep), en geen rij achtergelaten", !f.ok && f.reden === "teller" && aanroepen === 0 && db.rijen.alerts_log.length === 0, JSON.stringify(db.rijen.alerts_log));
  }
  {
    const db = new NepDb();
    const g = await metLivePlafond(db as never, { soort: "t", operaties: 3, nuMs: MIDDAG }, async () => { throw new Error("Google Ads API error (429): RESOURCE_EXHAUSTED {\"error\":{}}"); });
    check("een fout van Google: reden google, de reservering telt (Google telt hem ook)", !g.ok && g.reden === "google" && db.gebruikt() === 3);
  }
  {
    const db = new NepDb();
    const lees = async () => 1;
    const h1 = await metLivePlafond(db as never, { soort: "so", operaties: 5, sleutel: "gads-1", eensPerDag: true, nuMs: MIDDAG }, lees);
    const h2 = await metLivePlafond(db as never, { soort: "so", operaties: 5, sleutel: "gads-1", eensPerDag: true, nuMs: MIDDAG + 60_000 }, lees);
    const h3 = await metLivePlafond(db as never, { soort: "so", operaties: 5, sleutel: "gads-2", eensPerDag: true, nuMs: MIDDAG }, lees);
    check("eens per dag per klant: de tweede keer niet, een andere klant wel", h1.ok && !h2.ok && h2.reden === "vandaag_al" && h3.ok);
  }
  {
    // Review 444566d, punt 8: twee audits tegelijk lazen allebei live (de controle vóór de reservering zag elkaar niet).
    const db = new NepDb();
    let gelezen = 0;
    const lees = async () => { gelezen++; return 1; };
    const [a, b] = await Promise.all([
      metLivePlafond(db as never, { soort: "so", operaties: 5, sleutel: "gads-7", eensPerDag: true, nuMs: MIDDAG }, lees),
      metLivePlafond(db as never, { soort: "so", operaties: 5, sleutel: "gads-7", eensPerDag: true, nuMs: MIDDAG }, lees),
    ]);
    check("eens per dag, gelijktijdig: hoogstens één live lezing, en geen weggegooide reservering blijft staan", gelezen <= 1 && db.gebruikt() === gelezen * 5 && (!a.ok || !b.ok), JSON.stringify({ a, b, gelezen, gebruikt: db.gebruikt() }));
  }

  {
    // Review 444566d, punt 8: de accountlijst zonder MCC reserveerde 2 en corrigeerde achteraf tot 101.
    const gevraagd: number[] = [];
    const weiger = (async (_db: unknown, l: { operaties: number }) => { gevraagd.push(l.operaties); return { ok: false, reden: "plafond" }; }) as never;
    for (const bekend of [0, 37, 500]) {
      const p = lijstDepsOnderPlafond({} as never, "B", "instellingen_accounts", weiger, async () => Math.max(1, bekend));
      const fout = await p.deps.lijst!({} as never).then(() => null, (e: unknown) => e);
      check(`accountlijst: vooraf 1 + min(100, bekend) gereserveerd (bekend ${bekend})`, gevraagd.at(-1) === 1 + Math.min(100, Math.max(1, bekend)) && fout instanceof LijstNietNu && p.melding() === lijstNietNu("plafond"), `${gevraagd.at(-1)} ${p.melding()}`);
    }
  }

  console.log("2b. De live lezingen van de analyses: een eigen teller (18 december 2026)");
  {
    // Overdag vol: de analyse leest nog gewoon (eigen teller), en andersom.
    const db = new NepDb();
    db.rijen.alerts_log.push({ id: "vol", event_type: LIVE_LEZING_EVENT, dedupe_key: tellerSleutel("verbinding_testen", null, LIVE_PLAFOND_PER_QUOTUMDAG), sent_at: new Date(MIDDAG).toISOString() });
    const a = await metLivePlafond(db as never, { soort: "maand_zoektermen_vorig_jaar", operaties: 1, sleutel: "gads-1", nuMs: MIDDAG }, async () => 1);
    check("plafond van overdag vol: de maandanalyse leest nog (eigen teller)", a.ok);
    check("en zijn rij staat onder de analyseteller", db.rijen.alerts_log.some((r) => (r as { event_type?: unknown }).event_type === LIVE_ANALYSE_EVENT));
    check("de pool van een soort", livePool("maand_zoektermen_vorig_jaar").plafond === LIVE_ANALYSE_PER_QUOTUMDAG && livePool("verbinding_testen").plafond === LIVE_PLAFOND_PER_QUOTUMDAG);
    const db2 = new NepDb();
    db2.rijen.alerts_log.push({ id: "vol2", event_type: LIVE_ANALYSE_EVENT, dedupe_key: tellerSleutel("maand_zoektermen_vorig_jaar", null, LIVE_ANALYSE_PER_QUOTUMDAG), sent_at: new Date(MIDDAG).toISOString() });
    const b = await metLivePlafond(db2 as never, { soort: "maand_zoektermen_vorig_jaar", operaties: 1, sleutel: "gads-201", nuMs: MIDDAG }, async () => 1);
    check("analyseteller vol: de 201e maandanalyse leest niet live", !b.ok && b.reden === "plafond");
    const c = await metLivePlafond(db2 as never, { soort: "verbinding_testen", operaties: 2, nuMs: MIDDAG }, async () => 1);
    check("en overdag kan Verbinding testen nog (deelt niet met de analyses)", c.ok);
  }

  console.log("3. Second Opinion: de vier instellingen live of uit de eerdere audit van vandaag");
  {
    const db = new NepDb();
    const K = { credentials: {} as never, customerId: "1" };
    let live = 0;
    const getters = {
      getCampaignLocationTargets: async () => { live++; return [{ campaignName: "A", locationName: "Netherlands", locationType: "COUNTRY" }]; },
      getPMaxUrlExpansionSettings: async () => { live++; return []; },
      getAdGroupTargetingSettings: async () => { live++; return []; },
      getCampaignFrequencyCaps: async () => { live++; return []; },
    };
    const eerste = await leesAuditInstellingen(db as never, "gads-1", K, { getters, nuMs: MIDDAG });
    check("eerste audit van de dag: live, 4 getters, 5 operaties geteld", eerste.stand !== null && "bron" in eerste && eerste.bron === "live" && live === 4 && db.gebruikt() === AUDIT_INSTELLINGEN_OPERATIES);
    // De run slaat de stand op in second_opinion_runs.context (evaluator.ts runContext).
    db.rijen.second_opinion_runs.push({ client_id: "gads-1", created_at: new Date(MIDDAG).toISOString(), context: { liveInstellingen: eerste.stand } });
    const tweede = await leesAuditInstellingen(db as never, "gads-1", K, { getters, nuMs: MIDDAG + 3600_000 });
    check("tweede audit dezelfde dag: de stand van de eerste, geen Google", tweede.stand !== null && "bron" in tweede && tweede.bron === "eerdere_audit" && live === 4 && tweede.stand.locatie[0]?.locationName === "Netherlands");
    // Taak 33: geen venster van de nachtsync meer; het plafond is de enige weigering.
    const volDb = new NepDb();
    volDb.rijen.alerts_log.push({ id: "vol", event_type: LIVE_LEZING_EVENT, dedupe_key: tellerSleutel("x", null, LIVE_PLAFOND_PER_QUOTUMDAG), sent_at: new Date(OCHTEND).toISOString() });
    const ochtend = await leesAuditInstellingen(volDb as never, "gads-9", K, { getters, nuMs: OCHTEND });
    check("boven het plafond zonder eerdere stand: geen stand, met de vaste zin (geen sync- of quotumstatus)", ochtend.stand === null && "reden" in ochtend && ochtend.reden === INSTELLING_NIET_OPGEHAALD && live === 4);
    // Review 444566d, punt 3: een 429 op één onderdeel kwam letterlijk in `fouten`, en zo bij "Niet beoordeeld", in de
    // audit, de PDF en second_opinion_runs.context.liveInstellingen (naar de browser).
    const ruw = "Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Number of operations for explorer access, retry 61211s";
    const met429 = await leesAuditInstellingen(new NepDb() as never, "gads-3", K, {
      getters: { ...getters, getCampaignFrequencyCaps: async () => { recordFetchFailure("getCampaignFrequencyCaps", new Error(ruw)); return []; }, getAdGroupTargetingSettings: async () => { throw new Error(ruw); } },
      nuMs: MIDDAG,
    });
    const tekst = JSON.stringify(met429);
    check("een 429 op een onderdeel: de vaste zin in de stand, geen ruwe tekst", met429.stand !== null && met429.stand.fouten.frequentie === INSTELLING_NIET_OPGEHAALD && met429.stand.fouten.targeting === INSTELLING_NIET_OPGEHAALD && !/429|RESOURCE_EXHAUSTED|Google Ads API|opvragingen/.test(tekst), tekst);
    check("de vaste zin noemt geen quotum- of syncstatus", !/opvragingen|quotum|synchronisatie|bereikt/.test(INSTELLING_NIET_OPGEHAALD));
  }

  console.log("4. De rustige fout");
  {
    const ruw = new Error("Google Ads API error (429): RESOURCE_EXHAUSTED quotaError.RESOURCE_EXHAUSTED: Number of operations for explorer access, retry 61211s {\"error\":{\"code\":429,\"details\":[{}]}}");
    const gebruiker = rustigFoutLichaam(ruw, false);
    // Sinds 17 december 2026 herkend als het Google-quotum (lib/google-db/rustige-fout.ts, herkenFout): een eigen
    // code en vaste zin, nog steeds zonder Google-tekst, statuscode of quotumgetal.
    check("een gebruiker ziet de vaste zin van het quotum, zonder technische regel", gebruiker.error === FOUT_ZINNEN.google_quotum && gebruiker.code === "google_quotum" && !("technisch" in gebruiker) && !/Google Ads API|429|RESOURCE_EXHAUSTED|\{/.test(gebruiker.error), JSON.stringify(gebruiker));
    check("de rustige zin noemt geen Google-fout", !/Google Ads API|429|RESOURCE_EXHAUSTED|\{/.test(RUSTIGE_MELDING));
    const beheer = rustigFoutLichaam(ruw, true);
    check("een platformbeheerder krijgt één korte regel, zonder JSON", typeof beheer.technisch === "string" && beheer.technisch.includes("429") && !beheer.technisch.includes("{") && beheer.technisch.length <= 160, beheer.technisch);
    check("korteTechnischeRegel: alleen de eerste regel", korteTechnischeRegel(new Error("regel een\nregel twee")) === "regel een");
  }

  console.log("5. Conversieacties en zoektermen uit de database");
  {
    const a = conversieactieUitTabel({ conversion_action_id: "77", name: "Aankoop", category: "PURCHASE", status: "ENABLED", type: "WEBPAGE", primary_for_goal: true, default_value: "12.5", include_in_conversions_metric: true });
    check("conversieactie in de vorm van de getter", a.id === "77" && a.primaryForGoal && a.defaultValue === 12.5 && a.includeInConversionsMetric === true);
    const t = zoektermenUitDb([
      { search_term: "bank", campaign_name: "A", ad_group_name: "g", impressions: 10, clicks: 2, cost: "5", conversions: 0, conversions_value: 0, term_status: "NONE" },
      { search_term: "bank", campaign_name: "A", ad_group_name: "g", impressions: 10, clicks: 3, cost: 7, conversions: 1, conversions_value: 50, term_status: "NONE" },
      { search_term: "stoel", campaign_name: "A", ad_group_name: "g", impressions: 10, clicks: 0, cost: 1, conversions: 0, conversions_value: 0, term_status: "NONE" },
    ]);
    check("zoektermen: per term opgeteld over de maanden, zonder klik eruit", t.length === 1 && t[0].clicks === 5 && t[0].cost === 12 && t[0].conversions === 1);
    check("tekstlijst leest een JSON-tekst (zo schrijft de sync), een dubbel gecodeerde, en een array", tekstLijst("[\"a\",\"b\"]").length === 2 && tekstLijst(JSON.stringify("[\"a\"]")).length === 1 && tekstLijst(["x"]).length === 1 && tekstLijst("geen json").length === 0);
    const ad = advertentietekstenUitDb([
      { ad_id: "1", campaign_name: "A", ad_group_name: "g", month: "2026-11-01", headlines: "[\"oud\"]", descriptions: "[]", final_urls: "[]" },
      { ad_id: "1", campaign_name: "A", ad_group_name: "g", month: "2026-12-01", headlines: "[\"nieuw\"]", descriptions: "[]", final_urls: "[\"https://x\"]" },
    ]);
    check("advertentieteksten: de nieuwste maand per advertentie", ad.length === 1 && ad[0].headlines[0] === "nieuw" && ad[0].finalUrls[0] === "https://x");
    const l = landenMetKostenUitDb([{ campaign_name: "A", country_code: "nl", cost: 5 }, { campaign_name: "A", country_code: "BE", cost: 9 }, { campaign_name: "A", country_code: "DE", cost: 0 }]);
    check("landen met kosten, duurste eerst, zonder land zonder kosten", l.length === 2 && l[0].locationName === "Belgium" && l[1].locationName === "Netherlands");
  }

  console.log(`\n${passed} geslaagd, ${failed} mislukt`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
