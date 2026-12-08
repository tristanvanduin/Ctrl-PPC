// Fase 8 van de dashboard-indelingen: "Stel een indeling voor" (lib/indeling/ai-voorstel.ts en
// ai-voorstel-server.ts, route app/api/indeling/voorstel). De vlag, de demo-grens, rechten en pakket,
// het dagplafond, de drempel 0,8, de terugval op de regels, stap 2 met de validator, dat de AI nooit
// opslaat, de llm_usage-rijen, en dat er geen ruwe cijfers of namen naar een model gaan.
//
// GEEN MODELAANROEP: het beslisniveau en het lichte niveau zijn nep (geïnjecteerd), de database is
// FakeSupabase. Geen test zet OPENROUTER_API_KEY.
// Draaien: tsx --tsconfig ./tsconfig.json lib/indeling/__indeling_ai_test.ts

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeSupabase } from "../decision/__fake_supabase";
import { capabilityForApi } from "../auth/roles";
import { GEOCLONE_DEMO_IDS } from "../demo/geoclone-clients";
import { controleerVerzoek, leesBeslisAntwoord } from "../analysis/beslis-api";
import { LLMConfigFout, POGINGEN_PER_AANROEP, metVerbruik, type BeslisRespons, type OpenRouterResponse } from "../analysis/openrouter-client";
import { computeCallCost } from "../analysis/o2-targets-cost";
import { schatNiveauKosten } from "../analysis/uitgavenplafond";
import type { BeslisNiveauVerzoek, NiveauVerzoek } from "../analysis/llm-router";
import { voorstelUitRegels, type VoorstelInvoer } from "../benchmark/sjabloon-voorstel";
import { GEEN_EIGEN_INDELING_TEKST } from "../chat/toegang";
import { BLOK_IDS, MAX_BLOKKEN, type BlokId } from "./catalogus";
import { sjabloonBlokken } from "./sjablonen";
import { valideerIndeling } from "./valideer";
import { conceptAlsIndeling, conceptUitVoorstel, kiesSjabloon, kiesSjabloonVoor, opslagActie } from "./editor-staat";
import { bouwIndelingAntwoord } from "./indeling-server";
import { rechtenUitAntwoord } from "./use-indeling";
import { vergeetTabelstand } from "./keuze-opslag";
import {
  AI_SJABLONEN, BLOKKEN_MAX_TOKENS, INDELING_AI_DAGPLAFOND, KENMERK_SLEUTELS, blokkenSchema, herstartTijd, kenmerkenUitInvoer,
  leesClaim, leesIndelingAi, leesSjabloonBeslissing, magIndelingAiVoorKlant, schoonAiBlokken, sjabloonVraag, type AiKenmerken,
} from "./ai-voorstel";
import { behandelAiVoorstel, laadAiInvoer, voorafToetsen, type AiVoorstelDeps } from "./ai-voorstel-server";

let passed = 0, failed = 0;
function check(label: string, cond: boolean, detail = ""): void {
  if (cond) { passed += 1; console.log("  PASS  " + label); }
  else { failed += 1; console.error(`  FAIL  ${label}  ${detail}`); }
}

const wortel = join(import.meta.dirname, "..", "..");
const bron = (pad: string) => readFileSync(join(wortel, pad), "utf8");
const zonderCommentaar = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

// ── Nep-database met het dagplafond ─────────────────────────────────────────

type Rij = Record<string, unknown>;

/** FakeSupabase met de rpc van migratie 121 nagebootst, en een register van elke schrijfactie per tabel. */
class TelDb extends FakeSupabase {
  dag = "2026-12-07";
  schrijfacties: string[] = [];
  /** Zet een vast antwoord van de rpc (voor "onleesbaar"). */
  rpcData: unknown = undefined;

  override async rpc(naam: string, args?: Record<string, unknown>): Promise<{ data: unknown; error: { message: string } | null }> {
    this.rpcAanroepen.push({ naam, args });
    const fout = this.fouten[`rpc:${naam}`];
    if (fout) return { data: null, error: { message: fout } };
    if (this.rpcData !== undefined) return { data: this.rpcData, error: null };
    if (naam !== "claim_indeling_ai_voorstel" || !args) return { data: null, error: null };
    const tabel = (this.tables.indeling_ai_voorstellen ??= []);
    const aantal = tabel.filter((r) => r.agency_id === args.p_agency && r.dag === this.dag).length;
    if (aantal >= Number(args.p_max)) return { data: [{ toegestaan: false, gebruikt: aantal }], error: null };
    tabel.push({ agency_id: args.p_agency, client_id: args.p_client, aangevraagd_door: args.p_gebruiker, dag: this.dag, run_key: args.p_run_key });
    return { data: [{ toegestaan: true, gebruikt: aantal + 1 }], error: null };
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override from(table: string): any {
    const b = super.from(table);
    for (const m of ["insert", "upsert", "update", "delete"]) {
      const orig = b[m].bind(b);
      b[m] = (...a: unknown[]) => { this.schrijfacties.push(table); return orig(...a); };
    }
    return b;
  }
}

const RAI = { events: [{ id: "gt", name: "GreenTech Amsterdam", abbrev: "GTA", editions: [{ date: "2027-06-09" }] }] };

function maakDb(o: { instelling?: Rij | null; maanden?: Rij[] } = {}): TelDb {
  vergeetTabelstand();
  const db = new TelDb();
  db.seed("accounts", [
    { client_id: "demo-greentech", agency_id: "B1" },
    { client_id: "demo-b2", agency_id: "B2" },
    { client_id: "k1", agency_id: "B1" },
    { client_id: "demo-los", agency_id: null },
  ]);
  db.seed("agencies", [{ id: "B1", licentie: "growth" }, { id: "B2", licentie: "growth" }]);
  const instelling = o.instelling === undefined
    ? { client_id: "demo-greentech", bedrijfsmodel: "b2b", niche: null, sector: null, aov_segment: null, merchant_account_id: null, rai_events: null, channel_conversion_config: null }
    : o.instelling;
  if (instelling) db.seed("client_settings", [instelling]);
  db.seed("blended_account_monthly", o.maanden ?? [
    { client_id: "demo-greentech", month: "2026-10-01", channel: "google_ads", spend: 4321.09, conversion_value: 0, campaign_name: "Brand NL 2026" },
    { client_id: "demo-greentech", month: "2026-10-01", channel: "linkedin_ads", spend: 0, conversion_value: 0, campaign_name: "Brand NL 2026" },
  ]);
  return db;
}

// ── Nep-niveaus ─────────────────────────────────────────────────────────────

function respons(antwoorden: BeslisRespons["antwoorden"], kostenUsd: number | null = 0.0001): BeslisRespons {
  return { antwoorden, model: "test/beslis", aanbieder: null, id: null, promptTokens: 120, completionTokens: 0, cachedPromptTokens: 0, kostenUsd, latencyMs: 5, retries: 0 };
}

/** Het antwoord in de RUWE API-vorm, gelezen zoals callBeslissing het leest. */
const uitRuw = (ruw: unknown): BeslisRespons => respons({ sjabloon: leesBeslisAntwoord(sjabloonVraag(), ruw) });

function nepBeslis(maak: () => BeslisRespons) {
  const aanroepen: BeslisNiveauVerzoek[] = [];
  const fn = async (o: BeslisNiveauVerzoek): Promise<BeslisRespons> => { aanroepen.push(o); return maak(); };
  return { fn, aanroepen };
}
const kiest = (label: string, confidence = 0.91) => nepBeslis(() => uitRuw({ type: "choice", choice: label, confidence, probabilities: { [label]: confidence } }));

function nepNiveau(maak: () => Promise<OpenRouterResponse> | OpenRouterResponse) {
  const aanroepen: Array<{ niveau: string; opts: NiveauVerzoek }> = [];
  const fn = async (niveau: "licht", opts: NiveauVerzoek): Promise<OpenRouterResponse> => { aanroepen.push({ niveau, opts }); return maak(); };
  return { fn, aanroepen };
}
const licht = (output: string): OpenRouterResponse => ({
  output, model: "test/licht", tokensUsed: 300, promptTokens: 250, completionTokens: 50, latencyMs: 9, retries: 0, cachedPromptTokens: 0,
  parseStatus: "ok", kostenUsd: 0.0003, aanbieder: null, niveau: "licht", databeleid: "safety_retention",
});

const ADMIN = { id: "u-1", role: "admin" as const, scope: ["demo-greentech"], agencyIds: ["B1"], isPlatform: false };

function deps(db: TelDb | null, over: Partial<AiVoorstelDeps> = {}): AiVoorstelDeps {
  return {
    env: { INDELING_AI: "aan" },
    afgedwongen: true,
    gebruiker: ADMIN,
    db: db as unknown as SupabaseClient,
    apiKey: "test",
    nu: new Date("2026-12-07T10:00:00Z"),
    plafond: async () => ({ toestand: "geen_plafond", blokkeert: false }),
    beslis: kiest("leadgen_b2b").fn,
    niveau: nepNiveau(() => { throw new Error("niet verwacht"); }).fn,
    ...over,
  };
}

const usage = (db: TelDb) => (db.tables.llm_usage ?? []) as Rij[];
const LEEG: AiKenmerken = {
  business_model: "unknown", business_model_source: "none", niche: null, local_niche: false, sector_kind: "none",
  merchant_center: false, order_value_segment: false, revenue_signal: "no_data", lead_signal: false, linkedin_leads_count: false,
  channels: [], upcoming_fair: false,
};
const kenmerk = (over: Partial<AiKenmerken>): AiKenmerken => ({ ...LEEG, ...over });

/** Recursief: zit er ergens een getal in? */
function heeftGetal(x: unknown): boolean {
  if (typeof x === "number") return true;
  if (Array.isArray(x)) return x.some(heeftGetal);
  if (x && typeof x === "object") return Object.values(x).some(heeftGetal);
  return false;
}

async function main() {
  // ── Vlag en zichtbaarheid ─────────────────────────────────────────────────
  console.log("[1] de vlag en de knop");
  {
    const a = leesIndelingAi({});
    check("T1 zonder vlag: uit", !a.aan && !a.blokken && a.onleesbaar.length === 0);
    check("T1 ' Aan ' telt als aan", leesIndelingAi({ INDELING_AI: " Aan " }).aan);
    const ja = leesIndelingAi({ INDELING_AI: "ja" });
    check("T1 'ja' is uit en onleesbaar", !ja.aan && ja.onleesbaar.join() === "ja", JSON.stringify(ja));
    check("T1 blokken zonder INDELING_AI: uit", !leesIndelingAi({ INDELING_AI_BLOKKEN: "aan" }).blokken);
    check("T1 beide aan: blokken aan", leesIndelingAi({ INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" }).blokken);

    const db = maakDb();
    const b = kiest("lokaal");
    const n = nepNiveau(() => licht("{}"));
    const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { env: {}, beslis: b.fn, niveau: n.fn }));
    check("T2 vlag uit: 403 ai_uit, geen aanroep, geen claim", r.status === 403 && r.body.code === "ai_uit" && b.aanroepen.length === 0 && n.aanroepen.length === 0 && db.rpcAanroepen.length === 0, JSON.stringify(r));

    const ant = async (env: Record<string, string>, o: { clientId?: string; licentie?: string; g?: Parameters<typeof bouwIndelingAntwoord>[2]; afgedwongen?: boolean } = {}) => {
      const d = maakDb();
      if (o.licentie) d.tables.agencies = [{ id: "B1", licentie: o.licentie }];
      return (await bouwIndelingAntwoord(d as unknown as SupabaseClient, o.clientId ?? "demo-greentech", o.g ?? null, o.afgedwongen ?? false, { env })).antwoord!;
    };
    const zonder = await ant({});
    check("T3 zonder vlag: rechten zonder sleutel ai", zonder.rechten.eigen && !("ai" in zonder.rechten), JSON.stringify(zonder.rechten));
    const met = await ant({ INDELING_AI: "aan" });
    check("T4 met vlag, demo, growth: rechten.ai", met.rechten.ai === true, JSON.stringify(met.rechten));
    const basis = await ant({ INDELING_AI: "aan" }, { licentie: "basis" });
    check("T4 basispakket: geen ai", !("ai" in basis.rechten), JSON.stringify(basis.rechten));
    const viewer = await ant({ INDELING_AI: "aan" }, { afgedwongen: true, g: { id: "v", role: "viewer", scope: ["demo-greentech"], agencyIds: ["B1"], isPlatform: false } });
    check("T4 viewer: geen ai", !("ai" in viewer.rechten) && viewer.kijker, JSON.stringify(viewer.rechten));
    const k1Met = await ant({ INDELING_AI: "aan" }, { clientId: "k1" });
    const k1Zonder = await ant({}, { clientId: "k1" });
    check("T5 een echte klant: met de vlag precies hetzelfde antwoord", JSON.stringify(k1Met) === JSON.stringify(k1Zonder), JSON.stringify(k1Met));

    check("T6 rechtenUitAntwoord leest ai: true", rechtenUitAntwoord(true, { rechten: { eigen: true, ai: true } }).rechten.ai === true);
    check("T6 ai: 'ja' telt niet", !("ai" in rechtenUitAntwoord(true, { rechten: { eigen: true, ai: "ja" } }).rechten));
    check("T6 zonder ai geen sleutel", !("ai" in rechtenUitAntwoord(true, { rechten: { eigen: true } }).rechten));

    const editor = bron("components/dashboard/indeling-editor.tsx");
    const blok = editor.indexOf("{rechten.ai && (");
    const knop = editor.indexOf("data-ai-voorstel-knop");
    check("T7 de knop staat alleen binnen {rechten.ai && (", /\{rechten\.ai && \(/.test(editor) && knop > blok && blok > 0 && editor.split("data-ai-voorstel-knop").length === 2);
  }

  // ── Demo-grens ────────────────────────────────────────────────────────────
  console.log("[2] de demo-grens");
  {
    check("T8 demo-greentech", magIndelingAiVoorKlant("demo-greentech"));
    check("T8 gads-demo-greentech", magIndelingAiVoorKlant("gads-demo-greentech"));
    check("T8 een geo-kloon", GEOCLONE_DEMO_IDS.length > 0 && magIndelingAiVoorKlant(GEOCLONE_DEMO_IDS[0]));
    check("T8 demo-x1", magIndelingAiVoorKlant("demo-x1"));
    check("T8 toets-03 niet", !magIndelingAiVoorKlant("toets-03"));
    check("T8 k1 niet", !magIndelingAiVoorKlant("k1") && !magIndelingAiVoorKlant("1234567890"));
    check("T8 leeg niet", !magIndelingAiVoorKlant(""));
    const db = maakDb();
    const b = kiest("lokaal");
    const r = await behandelAiVoorstel({ clientId: "k1" }, deps(db, { beslis: b.fn, gebruiker: { ...ADMIN, scope: ["k1"] } }));
    check("T9 vlag aan, echte klant: 403 alleen_demo, 0 aanroepen, 0 rpc", r.status === 403 && r.body.code === "alleen_demo" && b.aanroepen.length === 0 && db.rpcAanroepen.length === 0, JSON.stringify(r));
  }

  // ── Rechten en licentie ───────────────────────────────────────────────────
  console.log("[3] rechten en pakket");
  {
    const probeer = async (over: Partial<AiVoorstelDeps>, db = maakDb(), body: unknown = { clientId: "demo-greentech" }) => {
      const b = kiest("lokaal");
      const r = await behandelAiVoorstel(body, deps(db, { beslis: b.fn, ...over }));
      return { r, b, db };
    };
    const v = await probeer({ gebruiker: { ...ADMIN, role: "viewer" } });
    check("T10 viewer: 403, 0 aanroepen", v.r.status === 403 && v.b.aanroepen.length === 0 && v.db.rpcAanroepen.length === 0, JSON.stringify(v.r));
    const bm = await probeer({ gebruiker: { ...ADMIN, role: "beurs_manager" } });
    check("T11 beurs_manager (geen settings:write): 403", bm.r.status === 403 && bm.b.aanroepen.length === 0);
    const vreemd = await probeer({ gebruiker: { ...ADMIN, agencyIds: ["B2"] } });
    check("T12 admin van B2 voor een klant van B1: 403 met het client-id", vreemd.r.status === 403 && vreemd.r.body.error === "Onvoldoende rechten voor klant demo-greentech", JSON.stringify(vreemd.r));
    // Een klant onder een eigen EN een vreemd bureau: de route kiest het vreemde, en weigert.
    const dbTwee = maakDb();
    dbTwee.tables.accounts = [{ client_id: "demo-greentech", agency_id: "B1" }, { client_id: "demo-greentech", agency_id: "B2" }];
    const twee = await probeer({}, dbTwee);
    check("T12b klant onder B1 en B2, admin van alleen B1: 403, 0 beslisaanroepen, 0 rpc",
      twee.r.status === 403 && twee.r.body.error === "Onvoldoende rechten voor klant demo-greentech" && twee.b.aanroepen.length === 0 && twee.db.rpcAanroepen.length === 0, JSON.stringify(twee.r));
    const dbTweeOm = maakDb();
    dbTweeOm.tables.accounts = [{ client_id: "demo-greentech", agency_id: "B2" }, { client_id: "demo-greentech", agency_id: "B1" }];
    const tweeOm = await probeer({}, dbTweeOm);
    check("T12b ook in de andere volgorde: 403", tweeOm.r.status === 403 && tweeOm.b.aanroepen.length === 0 && tweeOm.db.rpcAanroepen.length === 0, JSON.stringify(tweeOm.r));
    const dbCore = maakDb();
    dbCore.tables.agencies = [{ id: "B1", licentie: "core" }];
    const core = await probeer({}, dbCore);
    check("T13 licentie core: 403 pakket, tekst, 0 aanroepen, 0 rpc", core.r.status === 403 && core.r.body.code === "pakket" && core.r.body.error === GEEN_EIGEN_INDELING_TEKST && core.b.aanroepen.length === 0 && core.db.rpcAanroepen.length === 0, JSON.stringify(core.r));
    const los = await probeer({ afgedwongen: false, gebruiker: null }, maakDb(), { clientId: "demo-zonder-account" });
    check("T14 klant zonder bureau: 400", los.r.status === 400 && /alleen bij een klant van een bureau/.test(String(los.r.body.error)), JSON.stringify(los.r));

    const route = zonderCommentaar(bron("app/api/indeling/voorstel/route.ts"));
    check("T15 route: vereisKlantToegangUitBody met settings:write", /vereisKlantToegangUitBody\(request, "settings:write", clientId\)/.test(route));
    check("T15 route: requireUser() en letterlijk canAccessClient", /requireUser\(\)/.test(route) && /canAccessClient\(user\.scope, clientId\)/.test(route));
    check("T15 route: maxDuration 60 en geen GET", /export const maxDuration = 60;/.test(route) && !/export async function GET/.test(route));
    check("T15 de poortwachter eist settings:write", capabilityForApi("/api/indeling/voorstel", "POST") === "settings:write");
    const vrij = await probeer({ afgedwongen: false, gebruiker: null });
    const claim = vrij.db.rpcAanroepen.find((a) => a.naam === "claim_indeling_ai_voorstel");
    check("T16 zonder afdwinging: 200, claim met p_gebruiker null", vrij.r.status === 200 && !!claim && claim.args?.p_gebruiker === null, JSON.stringify(vrij.r));
    const zonderUser = await probeer({ afgedwongen: true, gebruiker: null });
    check("T16b met afdwinging zonder persoon: 401, 0 aanroepen", zonderUser.r.status === 401 && zonderUser.b.aanroepen.length === 0);
  }

  // ── Dagplafond ────────────────────────────────────────────────────────────
  console.log("[4] het dagplafond");
  {
    const db = maakDb();
    const b = kiest("leadgen_b2b");
    const resterend: number[] = [];
    let alle200 = true;
    for (let i = 0; i < INDELING_AI_DAGPLAFOND; i++) {
      const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { beslis: b.fn }));
      alle200 &&= r.status === 200;
      resterend.push(Number(r.body.resterend));
    }
    check("T17 twintig keer 200 met resterend 19..0", alle200 && resterend.join() === Array.from({ length: 20 }, (_, i) => 19 - i).join(), resterend.join());
    const voor = b.aanroepen.length;
    const vol = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { beslis: b.fn }));
    check("T17 de 21e: 429 dagplafond, met 20 en een tijd, en geen beslisaanroep", vol.status === 429 && vol.body.code === "dagplafond" && /20/.test(String(vol.body.error)) && /\d{2}:\d{2}/.test(String(vol.body.error)) && b.aanroepen.length === voor, JSON.stringify(vol));
    const b2 = await behandelAiVoorstel({ clientId: "demo-b2" }, deps(db, { beslis: b.fn, gebruiker: { ...ADMIN, scope: ["demo-b2"], agencyIds: ["B2"] } }));
    check("T18 een ander bureau telt apart", b2.status === 200, JSON.stringify(b2));
    db.dag = "2026-12-08";
    const morgen = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { beslis: b.fn }));
    check("T19 een andere dag telt opnieuw", morgen.status === 200, JSON.stringify(morgen));

    for (const [naam, zet] of [
      ["functie ontbreekt", (d: TelDb) => d.faalOp("rpc:claim_indeling_ai_voorstel", "Could not find the function public.claim_indeling_ai_voorstel")],
      ["willekeurige fout", (d: TelDb) => d.faalOp("rpc:claim_indeling_ai_voorstel", "connection reset")],
      ["onleesbaar (data null)", (d: TelDb) => { d.rpcData = null; }],
    ] as const) {
      const d = maakDb();
      zet(d);
      const bb = kiest("lokaal");
      const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(d, { beslis: bb.fn }));
      check(`T20 ${naam}: 503 plafond_onbekend, geen beslisaanroep`, r.status === 503 && r.body.code === "plafond_onbekend" && bb.aanroepen.length === 0, JSON.stringify(r));
    }
    check("T21 array met één rij: toegestaan", JSON.stringify(leesClaim([{ toegestaan: true, gebruikt: 3 }], null)) === JSON.stringify({ soort: "toegestaan", gebruikt: 3 }));
    check("T21 object: vol", leesClaim({ toegestaan: false, gebruikt: 20 }, null).soort === "vol");
    check("T21 lege array: onbekend", leesClaim([], null).soort === "onbekend");
    const pg = leesClaim(null, { code: "PGRST202", message: "x" });
    check("T21 PGRST202: onbekend/ontbreekt", pg.soort === "onbekend" && pg.reden === "ontbreekt");
    const tab = leesClaim(null, { code: "42P01", message: "relation does not exist" });
    check("T21 42P01: onbekend/ontbreekt", tab.soort === "onbekend" && tab.reden === "ontbreekt");

    const dg = maakDb();
    const gooit = nepBeslis(() => { throw new Error("OpenRouter 503: weg"); });
    const r22 = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(dg, { beslis: gooit.fn }));
    check("T22 een mislukte aanroep verbruikt de claim", r22.status === 200 && (dg.tables.indeling_ai_voorstellen ?? []).length === 1);

    const dm = maakDb();
    const bm = kiest("lokaal");
    const r23 = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(dm, { beslis: bm.fn, plafond: async () => ({ toestand: "over", blokkeert: true, tekort: 1, tekst: "X" }) }));
    check("T23 maandplafond: 429, 0 rpc, 0 aanroepen", r23.status === 429 && r23.body.code === "maandplafond" && r23.body.error === "X" && dm.rpcAanroepen.length === 0 && bm.aanroepen.length === 0, JSON.stringify(r23));

    const sql = bron("scripts/migrations/121_indeling_ai_voorstellen.sql");
    check("T24 migratie: GEDRAAID (8 december 2026), RLS, revoke, geen policy",
      /STATUS: GEDRAAID 8 december 2026/.test(sql) && /enable row level security/.test(sql) && /revoke all on table indeling_ai_voorstellen from public, anon, authenticated/.test(sql) && !/create policy/i.test(sql));
    check("T24 migratie: slot, grens, rechten op de functie, geen security definer",
      /pg_advisory_xact_lock/.test(sql) && /if v_aantal >= p_max/.test(sql)
      && /revoke execute on function claim_indeling_ai_voorstel\(uuid, text, uuid, text, integer\) from public, anon, authenticated/.test(sql)
      && /grant execute on function claim_indeling_ai_voorstel\(uuid, text, uuid, text, integer\) to service_role/.test(sql) && !/security definer/i.test(sql));
    check("T24 het plafond is 20", INDELING_AI_DAGPLAFOND === 20);
  }

  // ── Drempel en terugval ───────────────────────────────────────────────────
  console.log("[5] de drempel en de terugval");
  {
    const stap = async (beslis: ReturnType<typeof nepBeslis>, over: Partial<AiVoorstelDeps> = {}, db = maakDb()) => {
      const n = nepNiveau(() => licht('{"blokken":[]}'));
      const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { beslis: beslis.fn, niveau: n.fn, ...over }));
      return { r, n, db, body: r.body as Rij };
    };
    const lok = await stap(nepBeslis(() => uitRuw({ type: "choice", choice: "lokaal", confidence: 0.91, probabilities: { lokaal: 0.91, standaard: 0.07 } })));
    check("T25 lokaal 0,91: voorstel van het beslismodel",
      lok.r.status === 200 && lok.body.soort === "voorstel" && lok.body.bron === "beslismodel" && lok.body.sjabloon === "lokaal" && lok.body.zekerheid === 0.91 && lok.body.blokken === null && lok.body.blokkenStap === "uit", JSON.stringify(lok.body));
    check("T25 reden met Lokaal en 0,91, niveau niet aangeroepen", /Lokaal/.test(String(lok.body.reden)) && /0,91/.test(String(lok.body.reden)) && lok.n.aanroepen.length === 0);
    const kansen = lok.body.kansen as Record<string, number>;
    check("T25 de kansen komen mee", kansen.lokaal === 0.91 && kansen.standaard === 0.07, JSON.stringify(kansen));
    const gefilterd = leesSjabloonBeslissing(respons({ sjabloon: { type: "choice", keuze: "lokaal", kansen: { lokaal: 0.9, management: 0.1, x: 2 }, zekerheid: 0.9 } }));
    check("T25 kansen buiten de vaste set vallen weg", gefilterd.soort === "gekozen" && JSON.stringify(gefilterd.kansen) === '{"lokaal":0.9}', JSON.stringify(gefilterd));
    check("T25 een management-kans in het ruwe antwoord maakt het ongeldig (leesBeslisAntwoord)",
      leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "lokaal", confidence: 0.9, probabilities: { management: 0.1 } })).soort === "ongeldig");
    const acht = await stap(nepBeslis(() => uitRuw({ type: "choice", choice: "lokaal", confidence: 0.8 })));
    check("T26 precies 0,8: gekozen", acht.body.soort === "voorstel" && acht.body.bron === "beslismodel", JSON.stringify(acht.body));
    const onder = await stap(nepBeslis(() => uitRuw({ type: "choice", choice: "lokaal", confidence: 0.79 })));
    check("T27 0,79: geen voorstel, geen regels, geen niveau",
      onder.body.soort === "geen_voorstel" && onder.body.label === "lokaal" && onder.body.zekerheid === 0.79 && /niet zeker genoeg/.test(String(onder.body.reden)) && onder.n.aanroepen.length === 0 && !("bron" in onder.body), JSON.stringify(onder.body));
    const zonderZ = await stap(nepBeslis(() => uitRuw({ type: "choice", choice: "lokaal" })));
    check("T28 zonder confidence: geen voorstel met zekerheid 0", zonderZ.body.soort === "geen_voorstel" && zonderZ.body.zekerheid === 0, JSON.stringify(zonderZ.body));

    // De terugval: de invoer geeft volgens de regels Leadgen B2B (bedrijfsmodel b2b), niet Standaard.
    const geladen = await laadAiInvoer(maakDb() as unknown as SupabaseClient, "demo-greentech", "2026-12-07");
    const invoer = (geladen as { invoer: VoorstelInvoer }).invoer;
    const regels = voorstelUitRegels(invoer);
    check("T29 voorbereiding: de regels geven iets anders dan Standaard", regels.sjabloon === "leadgen_b2b", regels.sjabloon);
    for (const [naam, b] of [
      ["(a) de aanroep gooit", nepBeslis(() => { throw new Error("OpenRouter 503"); })],
      ["(b) een weigering", nepBeslis(() => uitRuw({ type: "refusal" }))],
      ["(c) geen sleutel sjabloon", nepBeslis(() => respons({}))],
      ["(d) ander type", nepBeslis(() => uitRuw({ type: "noul", noul: 0.9, confidence: 0.95 }))],
      ["(e) Management als al gelezen keuze", nepBeslis(() => respons({ sjabloon: { type: "choice", keuze: "management", kansen: {}, zekerheid: 0.99 } }))],
      ["(f) een onbekend label als al gelezen keuze", nepBeslis(() => respons({ sjabloon: { type: "choice", keuze: "merkbekendheid", kansen: {}, zekerheid: 0.99 } }))],
    ] as const) {
      const t = await stap(b, { env: { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" } });
      check(`T29 ${naam}: de regels, en geen niveau`,
        t.r.status === 200 && t.body.bron === "regels" && t.body.sjabloon === regels.sjabloon && String(t.body.reden).includes(regels.reden) && t.n.aanroepen.length === 0, JSON.stringify(t.body));
    }
    check("T29 leesSjabloonBeslissing: management is ongeldig", leesSjabloonBeslissing(respons({ sjabloon: { type: "choice", keuze: "management", kansen: {}, zekerheid: 0.95 } })).soort === "ongeldig");
    // Tegenstrijdig: het gekozen label heeft niet strikt de hoogste kans.
    const tegen = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.9, probabilities: { beurs: 0.3, standaard: 0.7 } }));
    check("T29b tegenstrijdig (beurs 0,3 tegen standaard 0,7, zekerheid 0,9): ongeldig", tegen.soort === "ongeldig" && /tegenstrijdig/.test(tegen.soort === "ongeldig" ? tegen.reden : ""), JSON.stringify(tegen));
    const gelijk = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.9, probabilities: { beurs: 0.5, lokaal: 0.5 } }));
    check("T29b gelijke stand: ongeldig", gelijk.soort === "ongeldig", JSON.stringify(gelijk));
    const ontbreekt = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.9, probabilities: { lokaal: 0.2 } }));
    check("T29b het gekozen label staat niet in de kansen: ongeldig", ontbreekt.soort === "ongeldig", JSON.stringify(ontbreekt));
    const hoogste = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.9, probabilities: { beurs: 0.6, lokaal: 0.4 } }));
    check("T29b het gekozen label strikt het hoogst: gekozen", hoogste.soort === "gekozen", JSON.stringify(hoogste));
    const tegenRoute = await stap(nepBeslis(() => uitRuw({ type: "choice", choice: "beurs", confidence: 0.9, probabilities: { beurs: 0.3, standaard: 0.7 } })));
    check("T29b tegenstrijdig via de route: de regels, niet Beurs", tegenRoute.body.bron === "regels" && tegenRoute.body.sjabloon === regels.sjabloon, JSON.stringify(tegenRoute.body));

    // Onder de drempel gaat de zekerheid voor de tegenstrijdigheid: onzeker, dus geen voorstel en geen regels.
    const onzekerGelijk = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.45, probabilities: { beurs: 0.45, lokaal: 0.45, standaard: 0.1 } }));
    check("T29b zekerheid 0,45 met gelijke stand: onzeker, niet ongeldig", onzekerGelijk.soort === "onzeker" && onzekerGelijk.zekerheid === 0.45, JSON.stringify(onzekerGelijk));
    const onzekerHoger = leesSjabloonBeslissing(uitRuw({ type: "choice", choice: "beurs", confidence: 0.5, probabilities: { beurs: 0.3, lokaal: 0.5 } }));
    check("T29b zekerheid 0,5 met een ander label hoger: onzeker", onzekerHoger.soort === "onzeker", JSON.stringify(onzekerHoger));
    for (const [naam, ruw] of [
      ["gelijke stand op 0,45", { type: "choice", choice: "beurs", confidence: 0.45, probabilities: { beurs: 0.45, lokaal: 0.45, standaard: 0.1 } }],
      ["lokaal hoger op 0,5", { type: "choice", choice: "beurs", confidence: 0.5, probabilities: { beurs: 0.3, lokaal: 0.5 } }],
    ] as const) {
      const t = await stap(nepBeslis(() => uitRuw(ruw)));
      check(`T29b via de route, ${naam}: geen voorstel en geen regels`,
        t.body.soort === "geen_voorstel" && !("bron" in t.body) && t.n.aanroepen.length === 0, JSON.stringify(t.body));
    }

    const cfg = await stap(nepBeslis(() => { throw new LLMConfigFout("geen model"); }));
    check("T30 LLMConfigFout: ook de regels, geen 5xx", cfg.r.status === 200 && cfg.body.bron === "regels", JSON.stringify(cfg.r));

    const vraag = sjabloonVraag();
    check("T31 de vraag: choice met precies AI_SJABLONEN, zonder management",
      vraag.type === "choice" && Object.keys(vraag.criteria).join() === AI_SJABLONEN.join() && !("management" in vraag.criteria));
    check("T31 het verzoek is geldig", controleerVerzoek({ state: { profile: LEEG }, questions: { sjabloon: vraag } }) === null);

    const src = zonderCommentaar(bron("lib/indeling/ai-voorstel.ts"));
    const terug = /export function voorstelUitTerugval\([^)]*\)[^{]*\{([\s\S]*?)\n\}/.exec(src)?.[1] ?? "";
    check("T32 de terugval roept geen model aan", terug.includes("voorstelUitRegels(") && !/niveau|callNiveau|beslis/i.test(terug), terug);
    const blokStart = src.indexOf("async function blokkenStap(");
    const callNiveaus = [...src.matchAll(/callNiveau\(/g)].map((m) => m.index ?? 0);
    check("T32 callNiveau alleen in de blokkenstap", blokStart > 0 && callNiveaus.length > 0 && callNiveaus.every((i) => i > blokStart), String(callNiveaus));
  }

  // ── Stap 2 en de validator ────────────────────────────────────────────────
  console.log("[6] de blokkenstap");
  {
    const MET_OMZET = [{ client_id: "demo-greentech", month: "2026-10-01", channel: "google_ads", spend: 4321.09, conversion_value: 20000, campaign_name: "Brand NL 2026" }];
    const metBlokken = { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" };
    const flow = async (beslis: ReturnType<typeof nepBeslis>, n: ReturnType<typeof nepNiveau>, env: Record<string, string> = metBlokken, db = maakDb(), body: unknown = { clientId: "demo-greentech" }) => {
      const r = await behandelAiVoorstel(body, deps(db, { env, beslis: beslis.fn, niveau: n.fn }));
      return { r, body: r.body as Rij, db };
    };
    const nUit = nepNiveau(() => licht("{}"));
    const uit = await flow(kiest("lokaal"), nUit, { INDELING_AI: "aan" });
    check("T33 blokkenvlag uit: geen niveau, blokkenStap uit", nUit.aanroepen.length === 0 && uit.body.blokkenStap === "uit");
    const nOnz = nepNiveau(() => licht("{}"));
    await flow(nepBeslis(() => uitRuw({ type: "choice", choice: "lokaal", confidence: 0.5 })), nOnz);
    const nReg = nepNiveau(() => licht("{}"));
    await flow(nepBeslis(() => { throw new Error("x"); }), nReg);
    check("T34 geen voorstel of regels: geen niveau", nOnz.aanroepen.length === 0 && nReg.aanroepen.length === 0);

    const T35_UIT = JSON.stringify({ blokken: [
      { id: "kerncijfers", metric: null }, { id: "bestaat_niet", metric: null }, { id: "doel", metric: "omzet" }, { id: "doel", metric: "conversies" },
      { id: "geo", metric: "roas" }, { id: "jaarprognose", metric: "conversies" },
    ] });
    const n35 = nepNiveau(() => licht(T35_UIT));
    const t35 = await flow(kiest("ecommerce"), n35, metBlokken, maakDb({ maanden: MET_OMZET }));
    const verwacht = [{ id: "kerncijfers" }, { id: "doel", metric: "omzet" }, { id: "geo" }, { id: "jaarprognose", metric: "omzet" }];
    check("T35 toegepast, onbekend weggelaten, metrics opgeschoond",
      t35.body.blokkenStap === "toegepast" && JSON.stringify(t35.body.weggelaten) === '["bestaat_niet"]' && JSON.stringify(t35.body.blokken) === JSON.stringify(verwacht), JSON.stringify(t35.body));
    check("T35 de uitkomst laat de validator door", valideerIndeling({ sjabloon: "ecommerce", blokken: t35.body.blokken }).ok);
    check("T35 de reden noemt de aanpassing en het weggelaten blok", /aangepast aan het profiel/.test(String(t35.body.reden)) && /1 onbekend blok weggelaten/.test(String(t35.body.reden)));

    const doelOmzet = JSON.stringify({ blokken: [{ id: "kerncijfers", metric: null }, { id: "doel", metric: "omzet" }] });
    const geen = schoonAiBlokken(doelOmzet, "ecommerce", "nieuw", kenmerk({ revenue_signal: "none" }));
    check("T36 geen omzet: de omzetmetric valt weg", geen.stap === "toegepast" && JSON.stringify(geen.blokken) === '[{"id":"kerncijfers"},{"id":"doel"}]', JSON.stringify(geen));
    const onbekend = schoonAiBlokken(doelOmzet, "ecommerce", "nieuw", kenmerk({ revenue_signal: "no_data" }));
    check("T36 geen maandrijen (no_data): de omzetmetric valt ook weg", onbekend.stap === "toegepast" && JSON.stringify(onbekend.blokken) === '[{"id":"kerncijfers"},{"id":"doel"}]', JSON.stringify(onbekend));
    const roasLead = schoonAiBlokken(JSON.stringify({ blokken: [{ id: "doel", metric: "roas" }] }), "leadgen_b2b", "nieuw", kenmerk({ revenue_signal: "no_data" }));
    check("T36 het tegenvoorbeeld: doel met roas bij leadgen en no_data, zonder roas", roasLead.stap === "toegepast" && JSON.stringify(roasLead.blokken) === '[{"id":"doel"}]', JSON.stringify(roasLead));
    const echt = schoonAiBlokken(doelOmzet, "ecommerce", "nieuw", kenmerk({ revenue_signal: "incidental" }));
    check("T36 wel omzet (incidental): de metric blijft", echt.stap === "toegepast" && echt.blokken[1].metric === "omzet", JSON.stringify(echt));

    const zonderKanaal = schoonAiBlokken(JSON.stringify({ blokken: [{ id: "kerncijfers", metric: null }, { id: "pacing", metric: null }] }), "standaard", "nieuw", LEEG);
    check("T37 standaard zonder kanaaltotalen: achteraan aangevuld", zonderKanaal.stap === "toegepast" && zonderKanaal.blokken.at(-1)?.id === "kanaaltotalen", JSON.stringify(zonderKanaal));
    const twaalf = BLOK_IDS.filter((id) => id !== "kanaaltotalen").slice(0, 12) as BlokId[];
    const vol = schoonAiBlokken(JSON.stringify({ blokken: twaalf.map((id) => ({ id, metric: null })) }), "standaard", "nieuw", LEEG);
    check("T37 twaalf andere: het laatste niet-vergrendelde valt weg, 12, geldig",
      vol.stap === "toegepast" && vol.blokken.length === MAX_BLOKKEN && vol.blokken.some((b) => b.id === "kanaaltotalen") && !vol.blokken.some((b) => b.id === twaalf[11])
      && valideerIndeling({ sjabloon: "standaard", blokken: vol.blokken }).ok, JSON.stringify(vol));

    const n38 = nepNiveau(() => licht("hallo"));
    const t38 = await flow(kiest("lokaal"), n38);
    check("T38 geen JSON: weggevallen, sjabloon blijft, 200", t38.r.status === 200 && t38.body.blokkenStap === "weggevallen" && t38.body.blokken === null && t38.body.sjabloon === "lokaal" && /Alleen het sjabloon/.test(String(t38.body.reden)), JSON.stringify(t38.body));
    const alleenOnbekend = schoonAiBlokken(JSON.stringify({ blokken: [{ id: "x", metric: null }, { id: "y", metric: null }] }), "lokaal", "nieuw", LEEG);
    check("T39 alleen onbekende ids: weggevallen", alleenOnbekend.stap === "weggevallen" && alleenOnbekend.weggelaten.join() === "x,y");
    const leegStd = schoonAiBlokken('{"blokken":[]}', "standaard", "nieuw", LEEG);
    check("T39b Standaard met een lege lijst: weggevallen, niet alleen Kanaaltotalen", leegStd.stap === "weggevallen" && leegStd.blokken === null && /geen bruikbare blokken/.test(leegStd.stap === "weggevallen" ? leegStd.melding : ""), JSON.stringify(leegStd));
    const fooStd = schoonAiBlokken('{"blokken":[{"id":"foo"},{"id":"bar"}]}', "standaard", "nieuw", LEEG);
    check("T39b Standaard met alleen onbekende ids: weggevallen", fooStd.stap === "weggevallen" && fooStd.weggelaten.join() === "foo,bar", JSON.stringify(fooStd));
    const n39 = nepNiveau(() => licht('{"blokken":[]}'));
    const t39 = await flow(kiest("standaard"), n39);
    check("T39b via de route: Standaard, alleen het sjabloon, geen 'aangepast'",
      t39.body.sjabloon === "standaard" && t39.body.blokkenStap === "weggevallen" && t39.body.blokken === null && !/aangepast aan het profiel/.test(String(t39.body.reden)), JSON.stringify(t39.body));
    const n40 = nepNiveau(() => licht(JSON.stringify({ blokken: sjabloonBlokken("lokaal", "nieuw").map((id) => ({ id, metric: null })) })));
    const t40 = await flow(kiest("lokaal"), n40);
    check("T40 gelijk aan het sjabloon: gelijk, blokken null", t40.body.blokkenStap === "gelijk" && t40.body.blokken === null, JSON.stringify(t40.body));
    const n41 = nepNiveau(() => { throw new Error("OpenRouter 500"); });
    const t41 = await flow(kiest("lokaal"), n41);
    check("T41 het niveau gooit: weggevallen, 200, sjabloon blijft", t41.r.status === 200 && t41.body.blokkenStap === "weggevallen" && t41.body.sjabloon === "lokaal", JSON.stringify(t41.body));

    // De tijdsgrens: een niveau dat nooit terugkomt.
    const dbHang = maakDb();
    const hang = nepNiveau(() => new Promise<OpenRouterResponse>(() => undefined));
    const start = Date.now();
    const rHang = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(dbHang, { env: metBlokken, beslis: kiest("lokaal").fn, niveau: hang.fn, blokkenBudgetMs: 30 }));
    const bHang = rHang.body as Rij;
    const timeout = usage(dbHang).find((u) => u.step_label === "Indelingvoorstel: blokken (time-out)");
    check("T41b stap 2 hangt: binnen de grens 200, weggevallen, 'duurde te lang'",
      rHang.status === 200 && bHang.blokkenStap === "weggevallen" && /duurde te lang/.test(String(bHang.reden)) && Date.now() - start < 2000, JSON.stringify(bHang));
    check("T41b een schattingsrij voor de verloren aanroep, na de rij van stap 1",
      !!timeout && timeout.niveau === "licht" && timeout.kosten_bron === "schatting" && timeout.call_label === "indeling" && usage(dbHang)[0].step_label === "Indelingvoorstel: sjabloon", JSON.stringify(usage(dbHang)));
    // De bovengrens, gelijk aan de schatting voor het maandplafond: alle pogingen, het duurste model.
    const pt = Number(timeout?.prompt_tokens), ct = Number(timeout?.completion_tokens);
    const perPoging = pt / POGINGEN_PER_AANROEP;
    check("T41b de schattingsrij telt alle pogingen (POGINGEN_PER_AANROEP keer invoer en uitvoer)",
      ct === BLOKKEN_MAX_TOKENS * POGINGEN_PER_AANROEP && Number.isInteger(perPoging) && perPoging > 100, JSON.stringify(timeout));
    check("T41b ... op het duurste model van de lichte keten",
      typeof timeout?.model === "string" && computeCallCost(String(timeout.model), perPoging, BLOKKEN_MAX_TOKENS) === schatNiveauKosten("licht", perPoging, BLOKKEN_MAX_TOKENS, "safety_retention"),
      String(timeout?.model));

    const s = blokkenSchema() as { additionalProperties: boolean; properties: { blokken: { maxItems: number; items: { additionalProperties: boolean; properties: Record<string, { enum: unknown[] }> } } } };
    const items = s.properties.blokken.items;
    check("T42 schema: ids uit de catalogus, max 12, strikt, geen voorKlant",
      JSON.stringify(items.properties.id.enum) === JSON.stringify(BLOK_IDS) && s.properties.blokken.maxItems === MAX_BLOKKEN && s.additionalProperties === false
      && items.additionalProperties === false && !("voorKlant" in items.properties));
    const v = n35.aanroepen[0];
    check("T42 het verzoek: licht, jsonMode, schema, temperatuur 0, 800 tokens, geen model",
      !!v && v.niveau === "licht" && v.opts.jsonMode === true && v.opts.jsonSchema?.name === "indeling_blokken" && v.opts.temperature === 0 && v.opts.maxTokens === BLOKKEN_MAX_TOKENS && !("model" in v.opts), JSON.stringify(v?.opts ?? null).slice(0, 200));
  }

  // ── Geen opslag door de AI ────────────────────────────────────────────────
  console.log("[7] de AI slaat niet op");
  {
    for (const env of [{ INDELING_AI: "aan" }, { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" }]) {
      const db = maakDb();
      const n = nepNiveau(() => licht(JSON.stringify({ blokken: [{ id: "kerncijfers", metric: null }, { id: "pacing", metric: null }] })));
      const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { env, beslis: kiest("lokaal").fn, niveau: n.fn }));
      check(`T43 ${Object.keys(env).length === 2 ? "met" : "zonder"} stap 2: alleen llm_usage en de claim`,
        r.status === 200 && db.schrijfacties.length > 0 && db.schrijfacties.every((t) => t === "llm_usage")
        && db.rpcAanroepen.every((a) => a.naam === "claim_indeling_ai_voorstel")
        && !db.tables.dashboard_indelingen && !db.tables.app_settings, JSON.stringify(db.schrijfacties));
    }
    for (const pad of ["lib/indeling/ai-voorstel.ts", "lib/indeling/ai-voorstel-server.ts", "app/api/indeling/voorstel/route.ts"]) {
      const code = zonderCommentaar(bron(pad));
      check(`T44 ${pad}: geen opslag van een indeling`,
        !/schrijfKeuzes|schrijfBureaustandaard|volgKeuze|"dashboard_indelingen"|"app_settings"|\/api\/indeling\/sjabloon/.test(code));
    }
    const editor = bron("components/dashboard/indeling-editor.tsx");
    const handler = /async function vraagVoorstel\(\) \{([\s\S]*?)\n {2}\}\n/.exec(editor)?.[1] ?? "";
    check("T45 de knophandler zet een concept, en slaat niet op", handler.includes("wijzig(conceptUitVoorstel(") && !handler.includes("slaOp(") && !handler.includes("/api/indeling/sjabloon"), handler.slice(0, 80));
    check("T45 een laat antwoord na sluiten wordt weggegooid", /if \(ctrl\.signal\.aborted\) return;/.test(handler) && /useEffect\(\(\) => \(\) => \{ aiVerzoek\.current\?\.abort\(\); \}, \[\]\);/.test(editor));

    // Een handmatige wijziging breekt een lopend voorstel af; het voorstel zelf niet.
    // Na de herstelknop draagt wijzig ook het voorbeeld (derde parameter); vanAi blijft de tweede.
    const wijzigSrc = /const wijzig = \(nieuw: Concept, vanAi = false, voorbeeld: DashboardIndeling = [^)]*\)\) => \{([\s\S]*?)\n {2}\};/.exec(editor)?.[1] ?? "";
    check("T45b wijzig breekt een lopend AI-verzoek af, behalve voor het voorstel zelf",
      /if \(!vanAi && aiVerzoek\.current\) \{\s*aiVerzoek\.current\.abort\(\);/.test(wijzigSrc) && /setAiBezig\(false\)/.test(wijzigSrc), wijzigSrc.slice(0, 120));
    check("T45b het antwoord zet zijn concept met vanAi = true", /wijzig\(conceptUitVoorstel\([^;]*\), true\);/.test(handler));
    check("T45b de aiVerzoek-ref staat vóór wijzig (anders is hij daar nog niet gedeclareerd)", editor.indexOf("const aiVerzoek = useRef") > 0 && editor.indexOf("const aiVerzoek = useRef") < editor.indexOf("const wijzig = "));

    check("T46 zonder blokken: gelijk aan de sjabloonchip", JSON.stringify(conceptUitVoorstel("lokaal", null, "nieuw", "omzet")) === JSON.stringify(kiesSjabloon("lokaal", "nieuw")));
    const lead = conceptUitVoorstel("leadgen_b2b", [{ id: "kerncijfers" }, { id: "doel", metric: "roas" }, { id: "jaarprognose", metric: "omzet" }], "nieuw", "leads");
    check("T46b leadstaal: roas en omzet vallen uit het voorstel (de keuzelijst biedt ze niet)",
      JSON.stringify(lead.blokken) === '[{"id":"kerncijfers"},{"id":"doel"},{"id":"jaarprognose"}]', JSON.stringify(lead.blokken));
    const omzetTaal = conceptUitVoorstel("leadgen_b2b", [{ id: "doel", metric: "roas" }], "nieuw", "omzet");
    check("T46b omzettaal: roas blijft", omzetTaal.blokken[0].metric === "roas", JSON.stringify(omzetTaal.blokken));
    check("T46b de editor geeft zijn taal mee, en het doel en de bureaustandaard (zoals de chip)",
      /conceptUitVoorstel\(data\.sjabloon, data\.blokken, weergave, taal, \{ doel: huidigLijstDoel, bureau: bureauIndeling \}\)/.test(handler));
    // Alleen een sjabloon met het sjabloon van de bureaustandaard, voor de klant: de blokken van het bureau,
    // net als de chip (kiesSjabloonVoor, herstelknop T-E16); Opslaan schrijft nog steeds { sjabloon, null }.
    const bureauStd = { sjabloon: "lokaal" as const, blokken: [{ id: "pacing" as const }, { id: "watnu" as const }] };
    const alsChip = conceptUitVoorstel("lokaal", null, "nieuw", "omzet", { doel: "klant", bureau: bureauStd });
    check("T46c zonder blokken, met doel en bureau: gelijk aan de sjabloonchip van de editor",
      JSON.stringify(alsChip) === JSON.stringify(kiesSjabloonVoor("lokaal", "nieuw", "klant", bureauStd))
      && alsChip.blokken.map((b) => b.id).join() === "pacing,watnu"
      && JSON.stringify((opslagActie(alsChip) as { indeling: unknown }).indeling) === JSON.stringify({ sjabloon: "lokaal", blokken: null }), JSON.stringify(alsChip));
    check("T46c als bureaustandaard: de kale sjabloonlijst",
      JSON.stringify(conceptUitVoorstel("lokaal", null, "nieuw", "omzet", { doel: "bureau", bureau: bureauStd })) === JSON.stringify(kiesSjabloon("lokaal", "nieuw")));
    const eigen = conceptUitVoorstel("ecommerce", [{ id: "kerncijfers" }, { id: "doel", metric: "omzet" }], "nieuw", "omzet");
    check("T46 met blokken: aangepast, volgt niet, pas Opslaan schrijft", eigen.aangepast && !eigen.volgt && opslagActie(eigen).soort === "keuze");
    check("T46 en de validator laat het door", valideerIndeling(conceptAlsIndeling(eigen)).ok);
  }

  // ── llm_usage ─────────────────────────────────────────────────────────────
  console.log("[8] llm_usage");
  {
    const db = maakDb();
    await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { beslis: kiest("lokaal").fn }));
    const rijen = usage(db);
    const claim = db.rpcAanroepen.find((a) => a.naam === "claim_indeling_ai_voorstel");
    const r0 = rijen[0] ?? {};
    check("T47 één rij voor stap 1, met labels, model, bureau, kosten en de run_key van de claim",
      rijen.length === 1 && r0.sop_type === "indeling" && r0.call_label === "beslissen" && r0.step_label === "Indelingvoorstel: sjabloon" && r0.niveau === null
      && r0.model === "test/beslis" && r0.agency_id === "B1" && r0.client_id === "demo-greentech" && r0.cost_usd === 0.0001 && r0.kosten_bron === "openrouter"
      && r0.run_key === claim?.args?.p_run_key, JSON.stringify(rijen));

    const db2 = maakDb();
    const n = nepNiveau(() => licht(JSON.stringify({ blokken: [{ id: "kerncijfers", metric: null }] })));
    await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db2, { env: { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" }, beslis: kiest("lokaal").fn, niveau: n.fn }));
    const r2 = usage(db2);
    check("T48 met stap 2: twee rijen, de tweede licht en indeling, zelfde run_key",
      r2.length === 2 && r2[1].call_label === "indeling" && r2[1].niveau === "licht" && r2[1].model === "test/licht" && r2[1].run_key === r2[0].run_key && r2[1].sop_type === "indeling", JSON.stringify(r2));

    const db3 = maakDb();
    await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db3, { beslis: nepBeslis(() => uitRuw({ type: "refusal" })).fn }));
    check("T49 een ongeldig antwoord is toch gelogd", usage(db3).length === 1);

    const db4 = maakDb();
    const metV = nepBeslis(() => { throw metVerbruik(new Error("x"), { kostenUsd: 0.0002, promptTokens: 10, completionTokens: 0, tokensUsed: 10, cachedPromptTokens: 0 }); });
    await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db4, { beslis: metV.fn }));
    const r4 = usage(db4);
    check("T50 een fout met verbruik: een rij '(mislukt)'", r4.length === 1 && r4[0].step_label === "Indelingvoorstel: sjabloon (mislukt)" && r4[0].cost_usd === 0.0002 && r4[0].niveau === null, JSON.stringify(r4));
    // Zonder verbruik: nooit verstuurd (configuratie, budget op) of geweigerd met een status: geen rij.
    for (const [naam, fout] of [
      ["een onbekende fout", () => new Error("x")],
      ["een LLMConfigFout", () => new LLMConfigFout("geen model")],
      ["het budget op vóór de eerste poging", () => metVerbruik(new Error("Beslismodel (indeling-sjabloon): budget op vóór de eerste poging."), { kostenUsd: null, promptTokens: 0, completionTokens: 0, tokensUsed: 0, cachedPromptTokens: 0 })],
      ["een HTTP-weigering", () => new Error("OpenRouter 503: geen aanbieder")],
    ] as const) {
      const db5 = maakDb();
      await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db5, { beslis: nepBeslis(() => { throw fout(); }).fn }));
      check(`T50 zonder verbruik, ${naam}: geen rij`, usage(db5).length === 0, JSON.stringify(usage(db5)));
    }
    // Verstuurd, geen antwoord (time-out van AbortSignal.timeout, netwerkfout): een schattingsrij.
    const tijd = () => metVerbruik(Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }), { kostenUsd: null, promptTokens: 0, completionTokens: 0, tokensUsed: 0, cachedPromptTokens: 0 });
    const r6: Rij[] = [];
    for (const [naam, fout] of [["een time-out", tijd], ["een netwerkfout", () => new TypeError("fetch failed")]] as const) {
      const db6 = maakDb();
      const t = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db6, { beslis: nepBeslis(() => { throw fout(); }).fn }));
      const rij = usage(db6)[0] ?? {};
      r6.push(rij);
      check(`T50b ${naam} zonder verbruik: een schattingsrij '(time-out)', niveau leeg, en de regels`,
        usage(db6).length === 1 && rij.step_label === "Indelingvoorstel: sjabloon (time-out)" && rij.call_label === "beslissen" && rij.niveau === null
        && rij.kosten_bron === "schatting" && Number(rij.prompt_tokens) > 0 && rij.sop_type === "indeling" && (t.body as Rij).bron === "regels", JSON.stringify(usage(db6)));
    }
    const alle = [...rijen, ...r2, ...usage(db3), ...r4, ...r6];
    check("T51 'beslissen' komt nooit in de kolom niveau", alle.every((u) => u.niveau === null || u.niveau === "licht"), JSON.stringify(alle.map((u) => u.niveau)));
  }

  // ── Geen ruwe data in de invoer ───────────────────────────────────────────
  console.log("[9] geen ruwe cijfers of namen naar een model");
  {
    const vol: VoorstelInvoer = {
      omzet12m: 123456.78, kosten12m: 9876.5, merchantAccountId: "MC-998877", sector: "ecommerce_mode", aovSegment: "hoog",
      bedrijfsmodel: "b2c", niche: "fysiotherapie", aankomendeBeurs: { naam: "GreenTech Amsterdam", datum: "9 jun 2027" }, linkedinLeadsTellen: true,
    };
    const k = kenmerkenUitInvoer(vol, ["google_ads", "linkedin_ads", "bing", null, 7]);
    const tekst = JSON.stringify(k);
    check("T52 precies de twaalf sleutels", Object.keys(k).sort().join() === [...KENMERK_SLEUTELS].sort().join() && KENMERK_SLEUTELS.length === 12, Object.keys(k).join());
    check("T52 geen enkel getal", !heeftGetal(k), tekst);
    const verboden = ["123456", "9876", "MC-998877", "ecommerce_mode", "hoog", "GreenTech", "2027", "demo-greentech"];
    check("T52 geen bedrag, id, sectorwaarde, beurs of datum", verboden.every((w) => !tekst.includes(w)), verboden.filter((w) => tekst.includes(w)).join());
    check("T52 kanalen alleen de bekende", JSON.stringify(k.channels) === '["google_ads","linkedin_ads"]');
    check("T52 omzet als signaal", k.revenue_signal === "real" && k.sector_kind === "ecommerce" && k.merchant_center && k.order_value_segment && k.upcoming_fair);

    // Wat er echt naar het beslisniveau en het lichte niveau ging, met een volle zaai.
    const db = maakDb({
      instelling: { client_id: "demo-greentech", bedrijfsmodel: "b2b", niche: "mijn geheime niche", sector: "b2b_saas", aov_segment: "hoog", merchant_account_id: "MC-998877", rai_events: RAI, channel_conversion_config: null },
    });
    const b = kiest("beurs");
    const n = nepNiveau(() => licht('{"blokken":[]}'));
    const r = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(db, { env: { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" }, beslis: b.fn, niveau: n.fn }));
    const state = b.aanroepen[0]?.state as Rij;
    const st = JSON.stringify(state);
    const prof = (state?.profile ?? {}) as Rij;
    check("T53 de state is precies { profile } met de twaalf kenmerken", r.status === 200 && Object.keys(state).join() === "profile" && Object.keys(prof).sort().join() === [...KENMERK_SLEUTELS].sort().join(), st);
    check("T53 de state heeft het bedrijfsmodel b2b (een 2 in een vaste waarde is geen getal)", prof.business_model === "b2b" && prof.upcoming_fair === true);
    check("T53 geen enkel getal in de state", !heeftGetal(state), st);
    const zaai = ["4321", "Brand NL", "GreenTech", "2026", "2027", "demo-greentech", "MC-998877", "hoog", "geheime", "B1", "b2b_saas"];
    check("T53 niets uit de zaai in de state", zaai.every((w) => !st.includes(w)), zaai.filter((w) => st.includes(w)).join());
    const v = n.aanroepen[0]?.opts;
    const prompt = `${v?.systemPrompt ?? ""}\n${v?.userMessage ?? ""}`;
    check("T53 de blokkenstap kreeg een prompt", !!v && prompt.length > 100);
    check("T53 niets uit de zaai in de prompt van stap 2", zaai.every((w) => !prompt.includes(w)), zaai.filter((w) => prompt.includes(w)).join());
    check("T54 geen bedrag en geen klant-id in de userMessage", !(v?.userMessage ?? "").includes("4321") && !(v?.userMessage ?? "").includes("demo-greentech"));
    check("T56 vrije niche-tekst: niche null, en de tekst nergens", prof.niche === null && !st.includes("mijn geheime niche"));

    const leeg = maakDb({ instelling: null, maanden: [] });
    const bl = kiest("standaard");
    const rl = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(leeg, { beslis: bl.fn }));
    check("T55 lege staat: de lege kenmerken, en het voorstel draait", rl.status === 200 && JSON.stringify((bl.aanroepen[0]?.state as Rij)?.profile) === JSON.stringify(LEEG), JSON.stringify(bl.aanroepen[0]?.state));

    const metNul = await laadAiInvoer(maakDb() as unknown as SupabaseClient, "demo-greentech", "2026-12-07");
    check("T52b laadAiInvoer: een kanaal met spend 0 valt weg", "kanalen" in metNul && metNul.kanalen.join() === "google_ads", JSON.stringify(metNul));
  }

  // ── Overig ────────────────────────────────────────────────────────────────
  console.log("[10] overig");
  {
    check("T57 winter: 01:00", herstartTijd(new Date("2026-12-07T10:00:00Z")) === "01:00", herstartTijd(new Date("2026-12-07T10:00:00Z")));
    check("T57 zomer: 02:00", herstartTijd(new Date("2026-07-07T10:00:00Z")) === "02:00");
    const db = maakDb();
    const r1 = await behandelAiVoorstel(null, deps(db));
    const r2 = await behandelAiVoorstel({}, deps(db));
    const r3 = await behandelAiVoorstel({ clientId: "demo-greentech", weergave: "xl" }, deps(db));
    check("T58 geen JSON, geen clientId, onbekende weergave: 400", r1.status === 400 && r2.status === 400 && r2.body.error === "clientId ontbreekt" && r3.status === 400 && r3.body.error === "onbekende weergave: xl");
    const v = voorafToetsen({ clientId: " demo-greentech " }, { INDELING_AI: "aan" });
    check("T58 het clientId wordt getrimd en weergave is standaard nieuw", v.ok && v.clientId === "demo-greentech" && v.weergave === "nieuw", JSON.stringify(v));
    const dbT = maakDb();
    const n = nepNiveau(() => licht('{"blokken":[]}'));
    const rt = await behandelAiVoorstel({ clientId: " demo-greentech " }, deps(dbT, { env: { INDELING_AI: "aan", INDELING_AI_BLOKKEN: "aan" }, beslis: kiest("lokaal").fn, niveau: n.fn }));
    const claim = dbT.rpcAanroepen.find((a) => a.naam === "claim_indeling_ai_voorstel");
    const um = JSON.parse(n.aanroepen[0]?.opts.userMessage ?? "{}") as { template_blocks?: string[] };
    check("T58 met spaties: 200, de claim en usage op het getrimde id, stap 2 met de nieuwe weergave",
      rt.status === 200 && claim?.args?.p_client === "demo-greentech" && usage(dbT).every((u) => u.client_id === "demo-greentech")
      && JSON.stringify(um.template_blocks) === JSON.stringify(sjabloonBlokken("lokaal", "nieuw")), JSON.stringify(rt));
    const dbK = maakDb();
    const rk = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(dbK, { apiKey: null }));
    check("T59 geen sleutel: 503 vóór de claim", rk.status === 503 && dbK.rpcAanroepen.length === 0, JSON.stringify(rk));
    const rd = await behandelAiVoorstel({ clientId: "demo-greentech" }, deps(null));
    check("T60 geen database: 503", rd.status === 503);
  }

  console.log(`\nRESULTAAT: ${passed} geslaagd, ${failed} gefaald\n`);
  if (failed > 0) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
