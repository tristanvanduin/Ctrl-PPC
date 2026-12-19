// De opslag van de analysewachtrij: een contract (WachtrijDb) met een uitvoering op Supabase (migratie 145). De
// simulatie (lib/scheduler/__wachtrij_simulatie_test.ts) gebruikt een uitvoering in het geheugen met hetzelfde contract
// (lib/scheduler/__wachtrij_geheugen.ts), die de regels van lib/scheduler/wachtrij-kern.ts volgt; de echte SQL staat in
// scripts/migrations/145_analyse_wachtrij.sql en wordt getoetst door scripts/proef-145/proef.sh.
//
// ZONDER MIGRATIE 145: beschikbaarheid() is "nee" (42P01, PGRST205: de tabel bestaat niet; PGRST202, 42883: de functie
// niet), en dan doet trigger-sops precies wat hij deed (synchroon, limit 1) en antwoordt de werker 503. Elke ANDERE fout
// is "fout": dan geen terugval op het oude pad maar een 503 voor deze tik (review 19 december 2026: een overbelaste
// database, PGRST003 of 57014, liet het oude pad een analyse buiten het plafond starten, precies op het slechtste moment).
//
// GROOTTE: rijen() leest in blokken van 1000 op een unieke volgorde (created_at, id), want PostgREST kapt een antwoord
// stil af op max-rows (1000), en de nieuwste rijen vielen dan weg (review 19 december 2026). Bij 2000 accounts: hoogstens
// 2000 x (4 kanalen x 3 cadansen + synthese) + 100 portfolio's = ~26.100 open rijen in het ergste geval (alles due), plus
// wat de laatste 3 dagen afrondde; MAX_RIJEN (100.000) laat daar ruim 3x marge en faalt hard daarboven, in plaats van stil
// een deel te verwerken. De verdeler leest per tik hoogstens drie keer (vullen, na vullen, claimbaar) plus de stand.

import type { SupabaseClient } from "@supabase/supabase-js";
import { logger } from "@/lib/logger";
import {
  VUL_INTERVAL_MS,
  type BudgetMomentopname, type Capaciteit, type Meting, type RijStatus, type Uitkomst, type VulActie, type WachtrijItem,
} from "./wachtrij-kern";
import { capaciteitUitRij, getal, iso, itemUitRij, rijUitVelden } from "./wachtrij-rijen";

export interface Afronding extends Uitkomst {
  meting: Meting | null;
}

/** "ja": 145 staat er; "nee": 145 ontbreekt (oude pad); "fout": niet te lezen (geen terugval, 503). */
export type Beschikbaarheid = "ja" | "nee" | "fout";

export interface WachtrijDb {
  /** Staan de tabellen en functies van migratie 145 er? */
  beschikbaarheid(): Promise<Beschikbaarheid>;
  /** Atomair: verlopen claims afsluiten, dan hoogstens één rij claimen (of niets). */
  claim(werker: string, nuMs: number): Promise<WachtrijItem | null>;
  /** Alleen met het juiste token en zolang de rij loopt. */
  rondAf(id: string, token: string, a: Afronding, nuMs: number): Promise<boolean>;
  meldOverbelasting(bron: string, nuMs: number): Promise<void>;
  /** Budgetstop: met een sleutel uit budget.bureaus (bureauSleutel, ook "geen") alleen die (ruimte 0 tot de volgende
   *  momentopname), met null platformbreed tot `totMs` (nooit korter dan een stop die er al staat). */
  meldBudget(totMs: number, reden: string, bureau: string | null): Promise<void>;
  zetBudget(b: BudgetMomentopname): Promise<void>;
  capaciteit(): Promise<Capaciteit | null>;
  /** De open rijen en die van de laatste 3 dagen (voor vullen en de stand). */
  rijen(nuMs: number): Promise<WachtrijItem[]>;
  schrijf(acties: readonly VulActie[]): Promise<number>;
  /** Neemt het vulmoment als het laatste langer dan VUL_INTERVAL_MS geleden was (atomair). */
  neemVulmoment(nuMs: number): Promise<boolean>;
  /** Hoeveel runs er buiten de wachtrij lopen (de knop, het oude pad; zelfde regel als claim_analyse). */
  handmatigLopend(nuMs: number): Promise<number>;
}

// ── Supabase ────────────────────────────────────────────────────────────────

const ONTBREEKT = new Set(["42P01", "PGRST205", "PGRST202", "42883", "PGRST204"]);
export function wijstOpOntbrekend(fout: { code?: string; message?: string } | null | undefined): boolean {
  if (!fout) return false;
  if (fout.code && ONTBREEKT.has(fout.code)) return true;
  return /does not exist|could not find the (?:table|function)|schema cache/i.test(fout.message ?? "");
}

/** De JSON-vorm van een budgetmomentopname in analyse_capaciteit.budget. */
export function budgetAlsJson(b: BudgetMomentopname): Record<string, unknown> {
  return {
    gelezen_op: new Date(b.gelezen_op).toISOString(), bureaus: b.bureaus, sleutel_over_usd: b.sleutel_over_usd,
    ...(b.sleutel_gelezen_op !== undefined ? { sleutel_gelezen_op: new Date(b.sleutel_gelezen_op).toISOString() } : {}),
    ...(b.zonder_grens === true ? { zonder_grens: true } : {}),
  };
}

const OPEN: RijStatus[] = ["wacht", "rij", "loopt", "uitgesteld"];
/** Meer rijen dan dit: hard falen (zie GROOTTE in de kop). */
export const MAX_RIJEN = 100_000;
const BLOK = 1000;

export function maakWachtrijDb(sb: SupabaseClient): WachtrijDb {
  let beschikbaarOp: { waarde: Beschikbaarheid; tot: number } | null = null;
  const fout = (wat: string, e: { message?: string } | null) => new Error(`analyse-wachtrij ${wat}: ${e?.message ?? "onbekend"}`);
  return {
    async beschikbaarheid() {
      if (beschikbaarOp && beschikbaarOp.tot > Date.now()) return beschikbaarOp.waarde;
      const { error } = await sb.from("analyse_capaciteit").select("id").eq("id", 1).limit(1);
      if (error && !wijstOpOntbrekend(error)) {
        // Niet onthouden: de volgende tik probeert het opnieuw.
        logger.warn(`[wachtrij] beschikbaarheid niet te lezen: ${error.message}`);
        return "fout";
      }
      const waarde: Beschikbaarheid = error ? "nee" : "ja";
      beschikbaarOp = { waarde, tot: Date.now() + 5 * 60_000 };
      return waarde;
    },
    async claim(werker, nuMs) {
      const { data, error } = await sb.rpc("claim_analyse", { p_werker: werker, p_nu: iso(nuMs) });
      if (error) throw fout("claim", error);
      const rijen = (Array.isArray(data) ? data : data ? [data] : []) as Record<string, unknown>[];
      return rijen.length > 0 && rijen[0]?.id ? itemUitRij(rijen[0]) : null;
    },
    async rondAf(id, token, a, nuMs) {
      const { data, error } = await sb.rpc("rond_analyse_af", {
        p_id: id, p_token: token, p_status: a.status, p_niet_voor: iso(a.niet_voor), p_code: a.code, p_fout: a.fout,
        p_meting: a.meting ?? {}, p_reden: a.reden, p_pogingen_nacht: a.pogingen_nacht, p_storingen_nacht: a.storingen_nacht,
        p_nachten_mislukt: a.nachten_mislukt, p_nu: iso(nuMs),
      });
      if (error) throw fout("afronden", error);
      return data === true;
    },
    async meldOverbelasting(bron, nuMs) {
      const { error } = await sb.rpc("meld_overbelasting", { p_bron: bron, p_nu: iso(nuMs) });
      if (error) throw fout("overbelasting melden", error);
    },
    async meldBudget(totMs, reden, bureau) {
      const { error } = await sb.rpc("meld_budget", { p_tot: iso(totMs), p_reden: reden, p_agency: bureau });
      if (error) throw fout("budget melden", error);
    },
    async zetBudget(b) {
      const { error } = await sb.rpc("zet_budget", { p_budget: budgetAlsJson(b) });
      if (error) throw fout("budget zetten", error);
    },
    async capaciteit() {
      const { data, error } = await sb.from("analyse_capaciteit").select("*").eq("id", 1).maybeSingle();
      if (error) throw fout("capaciteit lezen", error);
      return data ? capaciteitUitRij(data as Record<string, unknown>) : null;
    },
    async rijen(nuMs) {
      const sinds = new Date(nuMs - 3 * 86_400_000).toISOString();
      const uit: WachtrijItem[] = [];
      for (let van = 0; ; van += BLOK) {
        if (van >= MAX_RIJEN) throw new Error(`analyse-wachtrij rijen lezen: meer dan ${MAX_RIJEN} rijen; niet stil afgekapt (zie GROOTTE in lib/scheduler/wachtrij-db.ts)`);
        const { data, error } = await sb.from("analyse_wachtrij").select("*")
          .or(`status.in.(${OPEN.join(",")}),updated_at.gte.${sinds}`)
          .order("created_at", { ascending: true }).order("id", { ascending: true }).range(van, van + BLOK - 1);
        if (error) throw fout("rijen lezen", error);
        const blok = (data ?? []) as Record<string, unknown>[];
        uit.push(...blok.map(itemUitRij));
        if (blok.length < BLOK) return uit;
      }
    },
    async schrijf(acties) {
      let n = 0;
      const nieuw = acties.filter((a): a is Extract<VulActie, { soort: "nieuw" }> => a.soort === "nieuw").map((a) => rijUitVelden(a.rij));
      for (let i = 0; i < nieuw.length; i += 200) {
        const { data, error } = await sb.from("analyse_wachtrij").upsert(nieuw.slice(i, i + 200), { onConflict: "client_id,channel,soort,cyclus", ignoreDuplicates: true }).select("id");
        if (error) throw fout("vullen", error);
        n += (data ?? []).length;
      }
      for (const a of acties) {
        if (a.soort !== "wijzig") continue;
        // Alleen als status en geclaimd_op nog zijn wat de verdeler zag: een claim tussendoor wint, ook als de rij intussen
        // rij -> loopt -> rij ging (een herkansing). geclaimd_op komt altijd uit p_nu (milliseconden), dus gelijkheid werkt.
        let vraag = sb.from("analyse_wachtrij").update({ ...rijUitVelden(a.velden), updated_at: new Date().toISOString() })
          .eq("id", a.id).eq("status", a.van_status);
        vraag = a.van_geclaimd_op === null ? vraag.is("geclaimd_op", null) : vraag.eq("geclaimd_op", new Date(a.van_geclaimd_op).toISOString());
        const { data, error } = await vraag.select("id");
        if (error) throw fout("bijwerken", error);
        n += (data ?? []).length;
      }
      return n;
    },
    async neemVulmoment(nuMs) {
      const grens = new Date(nuMs - VUL_INTERVAL_MS).toISOString();
      const { data, error } = await sb.from("analyse_capaciteit").update({ laatst_gevuld_op: iso(nuMs) })
        .eq("id", 1).or(`laatst_gevuld_op.is.null,laatst_gevuld_op.lt.${grens}`).select("id");
      if (error) throw fout("vulmoment", error);
      return (data ?? []).length > 0;
    },
    async handmatigLopend(nuMs) {
      const { data, error } = await sb.rpc("analyse_handmatig_lopend", { p_nu: iso(nuMs) });
      if (error) throw fout("handmatig lopend", error);
      return getal(data);
    },
  };
}

/** De vlag: alleen precies "aan" zet de wachtrijmodus aan (een typefout verandert productie niet). */
export const WACHTRIJ_ENV = "ANALYSE_WACHTRIJ";
export function wachtrijVlagAan(env: Record<string, string | undefined> = process.env): boolean {
  return env[WACHTRIJ_ENV] === "aan";
}
