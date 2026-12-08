// De Supabase-client van een terugtest: een Proxy om de echte client. Zie docs/terugtest.md.
//
// LEZEN. `from(tabel)` zoekt de tijdregel op (lib/terugtest/tijdgrens.ts). Een tabel zonder regel
// gooit (fail closed). Bij `.select()` zet de proxy direct na de echte select de grensfilter erbij;
// wat de aanroeper daarna filtert, komt er achter (PostgREST combineert met EN). Het resultaat gaat
// door de terugrol van de regel (velden van later op null of herberekend). Kolommen die de terugrol
// nodig heeft maar de query niet selecteert, voegt de proxy toe en haalt hij daarna weer weg.
//
// SCHRIJVEN. Alles wordt opgevangen (geen verzoek, wel vastgelegd in ctx.opvang), behalve een
// insert op llm_usage: dat is echt geld, het plafond moet het tellen. Die gaat echt de database in,
// met sop_type "terugtest" en een call_label met de peildatum; ctx.kosten telt alleen wat landde.
//
// De rest van de client (rpc, storage, schema, functions, channel, realtime, auth) gooit: de
// Google-keten gebruikt het niet, en een nieuwe aanroep moet zichtbaar falen in plaats van ongezien
// data van na de peildatum binnen te laten.

import type { SupabaseClient } from "@supabase/supabase-js";
import { grensFilters, regelVoor, terugrolMetadata, type Rij, type Tijdregel } from "./tijdgrens";
import { meld, type Opvang, type TerugtestContext } from "./context";

export class TerugtestFout extends Error {
  constructor(tekst: string) {
    super(tekst);
    this.name = "TerugtestFout";
  }
}

const VERBODEN_OP_CLIENT = new Set(["rpc", "storage", "schema", "functions", "channel", "realtime", "auth", "removeChannel", "removeAllChannels"]);

function weiger(ctx: TerugtestContext, tekst: string): never {
  if (!ctx.geweigerd.includes(tekst)) ctx.geweigerd.push(tekst);
  throw new TerugtestFout(tekst);
}

/** Splits een kolomlijst op komma's buiten haakjes. */
function kolomDelen(cols: string): string[] {
  const delen: string[] = [];
  let diepte = 0;
  let huidig = "";
  for (const c of cols) {
    if (c === "(") diepte += 1;
    if (c === ")") diepte -= 1;
    if (c === "," && diepte === 0) {
      delen.push(huidig.trim());
      huidig = "";
    } else huidig += c;
  }
  if (huidig.trim()) delen.push(huidig.trim());
  return delen;
}

/** De kolomnaam van een selectdeel ("alias:kolom::tekst" -> kolom). */
function kolomNaam(deel: string): string {
  const zonderCast = deel.split("::")[0];
  const naCol = zonderCast.includes(":") ? zonderCast.split(":").pop()! : zonderCast;
  return naCol.trim();
}

function controleerEmbeds(ctx: TerugtestContext, tabel: string, regel: Tijdregel, cols: string): void {
  let rest = cols;
  for (const e of regel.embeds ?? []) rest = rest.split(e).join("");
  if (rest.includes("(")) weiger(ctx, `${tabel}: select met een embed (${cols.replace(/\s+/g, " ").trim()}) is in een terugtest niet toegestaan`);
}

/** Wat de proxy aan de select toevoegt, en dus na afloop weer weghaalt. */
function toeTeVoegen(cols: string, regel: Tijdregel): string[] {
  if (!regel.nodig || regel.nodig.length === 0) return [];
  const delen = kolomDelen(cols);
  if (delen.some((d) => d === "*")) return [];
  const aanwezig = new Set(delen.map(kolomNaam));
  return regel.nodig.filter((k) => !aanwezig.has(k));
}

type Thenable = PromiseLike<unknown> & Record<string, unknown>;

/**
 * Een thenable die elke kettingmethode slikt en met `resultaat()` oplost. Voor opgevangen
 * schrijfacties en voor het lezen van een opvangtabel.
 */
function opvangBouwer(maak: (st: { select: boolean; single: boolean; filters: Array<[string, unknown[]]> }) => unknown): Thenable {
  const st = { select: false, single: false, filters: [] as Array<[string, unknown[]]> };
  const bouwer: Thenable = new Proxy({} as Thenable, {
    get(_t, p) {
      if (p === "then") {
        return (ok: (v: unknown) => unknown, fout?: (e: unknown) => unknown) =>
          Promise.resolve().then(() => maak(st)).then(ok, fout);
      }
      if (typeof p === "symbol") return undefined;
      return (...args: unknown[]) => {
        if (p === "select") st.select = true;
        else if (p === "single" || p === "maybeSingle") st.single = true;
        else if (p !== "returns" && p !== "throwOnError" && p !== "abortSignal" && p !== "overrideTypes") st.filters.push([p, args]);
        return bouwer;
      };
    },
  });
  return bouwer;
}

function alsRijen(waarde: unknown): Rij[] | null {
  if (waarde === undefined || waarde === null) return null;
  return (Array.isArray(waarde) ? waarde : [waarde]) as Rij[];
}

function vangSchrijfactie(ctx: TerugtestContext, tabel: string, actie: Opvang["actie"], waarde: unknown): Thenable {
  const rijen = alsRijen(waarde);
  const opvang: Opvang = { tabel, actie, rijen: rijen ? rijen.map((r) => ({ ...r })) : null, filters: [], op: new Date().toISOString() };
  ctx.opvang.push(opvang);
  return opvangBouwer((st) => {
    opvang.filters = st.filters;
    const status = actie === "insert" || actie === "upsert" ? 201 : 204;
    let data: unknown = null;
    if (st.select) {
      if (actie === "insert" || actie === "upsert") {
        const terug = (opvang.rijen ?? []).map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }));
        if (opvang.rijen) opvang.rijen = terug;
        data = st.single ? (terug[0] ?? null) : terug;
      } else data = st.single ? null : [];
    }
    return { data, error: null, count: null, status, statusText: "opgevangen (terugtest)" };
  });
}

/** Een echte insert op llm_usage, herkenbaar als terugtest, met de kosten in ctx. */
function schrijfVerbruik(echt: SupabaseClient, ctx: TerugtestContext, waarde: unknown, opties: unknown): unknown {
  const rijen: Rij[] = (alsRijen(waarde) ?? []).map((r) => ({
    ...r,
    sop_type: "terugtest",
    call_label: `terugtest:${ctx.peildatum}:${String(r.call_label ?? r.step_label ?? "")}`,
  }));
  const bouwer = echt.from("llm_usage").insert(Array.isArray(waarde) ? rijen : rijen[0], opties as never);
  // Pas tellen als de insert gelukt is. recordUsage doet bij een ontbrekende kolom of een
  // check-fout (23514) een tweede insert van dezelfde aanroep; telde de eerste al mee, dan stond
  // die aanroep twee keer in het rapport. Zo is ctx.kosten wat er echt in llm_usage staat. (De
  // rem leunt hier niet op: die telt elk modelantwoord direct, zie remEur in context.ts.)
  return volgThen(bouwer as unknown as Thenable, ctx, (res) => {
    if (!res.error) {
      for (const r of rijen) {
        ctx.kosten.aanroepen += 1;
        ctx.kosten.eur += Number(r.cost_eur) || 0;
        if (r.kosten_bron !== "openrouter") ctx.kosten.schattingen += 1;
      }
    }
    return res;
  });
}

/** Wikkel een postgrest-bouwer: kettingmethoden blijven in de wikkel, `then` verwerkt na. */
function volgThen(bouwer: Thenable, ctx: TerugtestContext, naverwerk: (res: Record<string, unknown>) => unknown | Promise<unknown>): Thenable {
  let lopend: Promise<unknown> | null = null;
  const wikkel: Thenable = new Proxy(bouwer, {
    get(t, p) {
      if (p === "then") {
        return (ok: (v: unknown) => unknown, fout?: (e: unknown) => unknown) => {
          if (!lopend) {
            lopend = Promise.resolve(t).then((res) => naverwerk(res as Record<string, unknown>));
            ctx.lopend.push(lopend.catch(() => undefined));
          }
          return lopend.then(ok, fout);
        };
      }
      const v = Reflect.get(t, p, t);
      if (typeof v !== "function") return v;
      return (...args: unknown[]) => {
        const r = v.apply(t, args);
        return r === t ? wikkel : r;
      };
    },
  });
  return wikkel;
}

/** Campagnes met kosten vóór P (voor de metadata-terugrol), als "id:" en "naam:" sleutels. */
async function bekendeCampagnes(echt: SupabaseClient, ctx: TerugtestContext): Promise<Set<string>> {
  const bekend = new Set<string>();
  const stap = 1000;
  for (let van = 0; van < 50_000; van += stap) {
    const { data, error } = await echt.from("ads_campaign_monthly")
      .select("campaign_id, campaign_name")
      .eq("client_id", ctx.clientId).lt("month", ctx.grenzen.maandVoor).gt("cost", 0)
      .order("month", { ascending: true }).range(van, van + stap - 1);
    if (error) throw new TerugtestFout(`ads_campaign_metadata: campagnes vóór de peildatum niet te lezen (${error.message})`);
    for (const r of (data ?? []) as Rij[]) {
      if (r.campaign_id != null) bekend.add(`id:${String(r.campaign_id)}`);
      if (r.campaign_name != null) bekend.add(`naam:${String(r.campaign_name)}`);
    }
    if (!data || data.length < stap) break;
  }
  return bekend;
}

function leesTabel(echt: SupabaseClient, ctx: TerugtestContext, tabel: string, regel: Tijdregel, cols: string | undefined, opties: unknown): unknown {
  if (regel.soort === "geblokkeerd") weiger(ctx, `${tabel}: geblokkeerd in een terugtest (${regel.reden ?? "geen reden"})`);
  if (!(tabel in ctx.toegepast)) ctx.toegepast[tabel] = regel.uitleg;
  if (regel.soort === "opvang") {
    return opvangBouwer((st) => ({ data: st.single ? null : [], error: null, count: 0, status: 200, statusText: "opgevangen (terugtest)" }));
  }
  const kolommen = cols ?? "*";
  controleerEmbeds(ctx, tabel, regel, kolommen);
  const head = Boolean((opties as { head?: boolean } | undefined)?.head);
  const heeftTerugrol = Boolean(regel.terugrol) || tabel === "ads_campaign_metadata";
  if (head && regel.verwijdertRijen) weiger(ctx, `${tabel}: een head/count-query kan de terugrol niet toepassen`);
  const extra = head ? [] : toeTeVoegen(kolommen, regel);
  const selectie = extra.length > 0 ? `${kolommen}, ${extra.join(", ")}` : kolommen;
  let bouwer = echt.from(tabel).select(selectie, opties as never) as unknown as Record<string, (...a: unknown[]) => unknown>;
  for (const [op, kolom, waarde] of grensFilters(regel, ctx.grenzen)) {
    bouwer = bouwer[op](kolom, waarde) as typeof bouwer;
  }
  return volgThen(bouwer as unknown as Thenable, ctx, async (res) => {
    const data = res.data;
    if (res.error || data === null || data === undefined || head) return res;
    const enkel = !Array.isArray(data);
    let rijen = (enkel ? [data] : data) as Rij[];
    const melder = (t: string) => meld(ctx, t);
    if (heeftTerugrol) {
      if (tabel === "ads_campaign_metadata") rijen = terugrolMetadata(rijen, ctx.grenzen, await bekendeCampagnes(echt, ctx), melder);
      else rijen = regel.terugrol!(rijen, ctx.grenzen, melder);
    }
    if (extra.length > 0) {
      rijen = rijen.map((r) => {
        const kopie = { ...r };
        for (const k of extra) delete kopie[k];
        return kopie;
      });
    }
    ctx.gelezen[tabel] = (ctx.gelezen[tabel] ?? 0) + rijen.length;
    return { ...res, data: enkel ? (rijen[0] ?? null) : rijen };
  });
}

function tabelProxy(echt: SupabaseClient, ctx: TerugtestContext, tabel: string): unknown {
  const regel = regelVoor(tabel);
  if (!regel) weiger(ctx, `tabel ${tabel} staat niet in TIJDREGELS`);
  return {
    select: (cols?: string, opties?: unknown) => leesTabel(echt, ctx, tabel, regel, cols, opties),
    insert: (waarde: unknown, opties?: unknown) =>
      tabel === "llm_usage" ? schrijfVerbruik(echt, ctx, waarde, opties) : vangSchrijfactie(ctx, tabel, "insert", waarde),
    upsert: (waarde: unknown) => vangSchrijfactie(ctx, tabel, "upsert", waarde),
    update: (waarde: unknown) => vangSchrijfactie(ctx, tabel, "update", waarde),
    delete: () => vangSchrijfactie(ctx, tabel, "delete", null),
  };
}

/** De client die de Google-keten in een terugtest krijgt. */
export function maakTerugtestClient(echt: SupabaseClient, ctx: TerugtestContext): SupabaseClient {
  return new Proxy(echt, {
    get(t, p) {
      if (p === "from") return (tabel: string) => tabelProxy(t, ctx, tabel);
      if (typeof p === "string" && VERBODEN_OP_CLIENT.has(p)) {
        // Een functie (rpc) én een object (storage.from): elke aanroep en elke eigenschap gooit.
        const nee = () => weiger(ctx, `${p} op de client is in een terugtest niet toegestaan`);
        return new Proxy(function verboden() {}, { apply: nee, get: nee });
      }
      return Reflect.get(t, p, t);
    },
  }) as SupabaseClient;
}
