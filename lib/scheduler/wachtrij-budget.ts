// De budgetmomentopname van de analysewachtrij: per bureau de ruimte onder LLM_MAAND_PLAFOND_EUR, en wat er op de
// OpenRouter-sleutel over is. De verdeler zet hem elke tik met zet_budget; claim_analyse claimt alleen met een
// momentopname van hoogstens 35 minuten oud, en reserveert per run (BUDGET IN DE CLAIM, onder dezelfde lock als het
// plafond: twee werkers van hetzelfde bureau kunnen niet allebei de laatste ruimte zien).
//
// - De maandsom per bureau in één vraag (llm_maandsom_per_bureau, migratie 145): sum(coalesce(cost_usd / USD_PER_EUR,
//   cost_eur)), zoals bedragEurVanRij, plus het aantal rijen zonder bedrag. Vervangt het pagineren over ~50.000 rijen
//   per tik (leesMaandverbruik). USD_PER_EUR gaat als parameter mee: geen tweede constante.
// - De sleutel eens per SLEUTEL_INTERVAL_MS (GET /key): de kleinste van limit_remaining en
//   effective_budget.remaining_usd als die er zijn (de laatste is NIET nagekeken; zie open punt 1 in de kop van
//   app/api/cron/trigger-sops/route.ts). Tussendoor de vorige waarde uit de momentopname.
// - Elke leesfout: null, dus geen verversing (dicht bij twijfel: na 35 minuten claimt niemand meer).
// - Een rij ZONDER bureau ("geen") krijgt de ruimte van het hele platform, zoals controleerPlafond(null) in de route hem
//   rekent: met alleen de rijen zonder bureau zag de wachtrij ruimte die de route niet zag, en kwam zo'n rij elke vulling
//   terug (review 19 december 2026).
// - Zonder enige grens (geen LLM_MAAND_PLAFOND_EUR en geen limiet op de sleutel) claimt niemand, tenzij
//   ANALYSE_WACHTRIJ_ZONDER_BUDGETGRENS=bewust (zonder_grens in de momentopname): AGENTS.md, "elke externe grens heeft een
//   eigen rem in onze code". Let op: het plafond geldt PER BUREAU; een europlafond voor het hele platform is er alleen via
//   de limiet op de sleutel.

import type { SupabaseClient } from "@supabase/supabase-js";
import { leesPlafond, maandStart } from "@/lib/analysis/uitgavenplafond";
import { USD_PER_EUR } from "@/lib/analysis/o2-targets-cost";
import type { SleutelAntwoord } from "@/lib/analysis/openrouter-sleutel";
import {
  GEEN_BUREAU, SLEUTEL_INTERVAL_MS, ruimteVoorBureau,
  type BudgetMomentopname, type Capaciteit, type WachtrijSoort,
} from "./wachtrij-kern";

/** Wat er op de sleutel over is volgens het antwoord van GET /key, of null (geen limiet bekend). */
export function sleutelOverUsd(a: SleutelAntwoord): number | null {
  const waarden: number[] = [];
  if (typeof a.limit === "number" && Number.isFinite(a.limit)) {
    const over = typeof a.limit_remaining === "number" && Number.isFinite(a.limit_remaining) ? a.limit_remaining : a.limit - (a.usage ?? 0);
    waarden.push(Math.max(0, over));
  }
  const eb = a.effective_budget?.remaining_usd;
  if (typeof eb === "number" && Number.isFinite(eb)) waarden.push(Math.max(0, eb));
  return waarden.length > 0 ? Math.min(...waarden) : null;
}

/** Alleen precies "bewust" laat de wachtrij claimen zonder plafond en zonder sleutellimiet. */
export const ZONDER_GRENS_ENV = "ANALYSE_WACHTRIJ_ZONDER_BUDGETGRENS";
export function zonderGrensBewust(env: Record<string, string | undefined> = process.env): boolean {
  return env[ZONDER_GRENS_ENV] === "bewust";
}

export interface BudgetBronnen {
  /** Per bureau besteed (euro) en het aantal rijen zonder bedrag, deze kalendermaand (UTC). Gooit bij een leesfout. */
  maandsom(): Promise<Map<string, { besteed: number; onbekend: number }>>;
  /** GET /key; gooit bij een fout. */
  sleutel(): Promise<SleutelAntwoord>;
}

/**
 * De momentopname, of null bij een leesfout. `bureaus`: elk bureau met een rij in de wachtrij (een bureau dat er niet in
 * staat, claimt niets). `vorige`: de vorige momentopname uit analyse_capaciteit (voor de sleutel tussen twee lezingen).
 */
export async function maakBudgetMomentopname(
  bronnen: BudgetBronnen,
  bureaus: readonly (string | null)[],
  vorige: Capaciteit["budget"],
  nuMs: number,
  env: Record<string, string | undefined> = process.env,
): Promise<BudgetMomentopname | null> {
  try {
    const plafond = leesPlafond(env);
    const som = plafond === null ? new Map<string, { besteed: number; onbekend: number }>() : await bronnen.maandsom();
    const uit: Record<string, number | null> = {};
    let platform = { besteed: 0, onbekend: 0 };
    for (const v of som.values()) platform = { besteed: platform.besteed + v.besteed, onbekend: platform.onbekend + v.onbekend };
    for (const b of bureaus) {
      const sleutel = b ?? GEEN_BUREAU;
      // Zonder bureau: platformbreed, zoals controleerPlafond(null) (de som komt per bureau binnen, "geen" erbij).
      const s = b ? som.get(b) : platform;
      uit[sleutel] = ruimteVoorBureau(plafond, s?.besteed ?? 0, s?.onbekend ?? 0);
    }
    let sleutelOver: number | null;
    let gelezenOp: number;
    if (vorige && vorige.sleutel_gelezen_op !== undefined && nuMs - vorige.sleutel_gelezen_op < SLEUTEL_INTERVAL_MS) {
      sleutelOver = vorige.sleutel_over_usd;
      gelezenOp = vorige.sleutel_gelezen_op;
    } else {
      sleutelOver = sleutelOverUsd(await bronnen.sleutel());
      gelezenOp = nuMs;
    }
    return {
      gelezen_op: nuMs, bureaus: uit, sleutel_over_usd: sleutelOver, sleutel_gelezen_op: gelezenOp,
      ...(zonderGrensBewust(env) ? { zonder_grens: true } : {}),
    };
  } catch {
    return null;
  }
}

/** De bronnen op Supabase en OpenRouter. */
export function budgetBronnen(sb: SupabaseClient, haalSleutel: () => Promise<SleutelAntwoord>, nu: Date = new Date()): BudgetBronnen {
  return {
    async maandsom() {
      const { data, error } = await sb.rpc("llm_maandsom_per_bureau", { p_vanaf: maandStart(nu), p_usd_per_eur: USD_PER_EUR });
      if (error) throw new Error(error.message);
      const uit = new Map<string, { besteed: number; onbekend: number }>();
      for (const r of (data ?? []) as Array<{ agency_id: string | null; besteed_eur: number | string | null; onbekend: number | string | null }>) {
        uit.set(r.agency_id ?? GEEN_BUREAU, { besteed: Number(r.besteed_eur ?? 0) || 0, onbekend: Number(r.onbekend ?? 0) || 0 });
      }
      return uit;
    },
    sleutel: haalSleutel,
  };
}

/** p95 per soort uit llm_usage (30 dagen, per run opgeteld), of een lege functie bij een leesfout. */
export async function leesP95(sb: SupabaseClient, nuMs: number): Promise<(soort: WachtrijSoort) => number | null> {
  const { data, error } = await sb.rpc("llm_run_p95", { p_vanaf: new Date(nuMs - 30 * 86_400_000).toISOString(), p_usd_per_eur: USD_PER_EUR });
  if (error) return () => null;
  const perSopType = new Map<string, number>();
  for (const r of (data ?? []) as Array<{ sop_type: string; p95_eur: number | string | null }>) {
    const v = Number(r.p95_eur);
    if (r.sop_type && Number.isFinite(v)) perSopType.set(r.sop_type, v);
  }
  // De hoogste p95 over de kanalen van een cadans: een reservering mag te ruim zijn, niet te krap.
  const bij = (pred: (s: string) => boolean) => {
    const w = [...perSopType.entries()].filter(([s]) => pred(s)).map(([, v]) => v);
    return w.length ? Math.max(...w) : null;
  };
  const tabel: Record<WachtrijSoort, number | null> = {
    monthly: bij((s) => s === "monthly" || s.endsWith("_monthly")),
    biweekly: bij((s) => s === "biweekly" || s.endsWith("_biweekly")),
    weekly: bij((s) => s === "weekly" || s.endsWith("_weekly")),
    synthese: bij((s) => s === "cross_channel"),
    portfolio: bij((s) => s.includes("portfolio")),
  };
  return (soort) => tabel[soort];
}
