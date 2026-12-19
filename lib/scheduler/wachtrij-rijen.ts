// Van databaserijen (analyse_wachtrij, analyse_capaciteit, migratie 145) naar de vorm van lib/scheduler/wachtrij-kern.ts
// en terug. Apart van wachtrij-db.ts: dit leest alleen, en de schrijvers op analyse_capaciteit staan in een vaste lijst
// (lib/auth/__betaalschakelaars_test.ts, T2g).

import type { Capaciteit, Meting, RijStatus, WachtrijItem } from "./wachtrij-kern";

const ms = (iso: unknown): number | null => {
  if (typeof iso !== "string" || !iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
};
export const iso = (t: number | null | undefined): string | null => (t === null || t === undefined ? null : new Date(t).toISOString());
export const getal = (v: unknown, standaard = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : standaard;
};

export function itemUitRij(r: Record<string, unknown>): WachtrijItem {
  return {
    id: String(r.id), client_id: String(r.client_id), agency_id: r.agency_id ? String(r.agency_id) : null,
    soort: r.soort as WachtrijItem["soort"], channel: r.channel as WachtrijItem["channel"], sop_type: String(r.sop_type),
    afrond_sectie: r.afrond_sectie ? String(r.afrond_sectie) : null, cyclus: String(r.cyclus), status: r.status as RijStatus,
    reden: r.reden ? String(r.reden) : null, venster_van: ms(r.venster_van), venster_tot: ms(r.venster_tot), niet_voor: ms(r.niet_voor),
    prioriteit: getal(r.prioriteit), pogingen_nacht: getal(r.pogingen_nacht), storingen_nacht: getal(r.storingen_nacht),
    nachten_mislukt: getal(r.nachten_mislukt), claim_token: r.claim_token ? String(r.claim_token) : null, geclaimd_op: ms(r.geclaimd_op),
    lease_tot: ms(r.lease_tot), job_id: r.job_id ? String(r.job_id) : null, reservering_eur: getal(r.reservering_eur),
    reservering_usd: getal(r.reservering_usd), laatste_code: r.laatste_code ? String(r.laatste_code) : null,
    laatste_fout: r.laatste_fout ? String(r.laatste_fout) : null, meting: (r.meting as Meting | null) ?? null,
    created_at: ms(r.created_at) ?? 0, updated_at: ms(r.updated_at) ?? 0,
  };
}

export function rijUitVelden(v: Partial<WachtrijItem>): Record<string, unknown> {
  const uit: Record<string, unknown> = {};
  for (const [k, w] of Object.entries(v)) {
    if (["venster_van", "venster_tot", "niet_voor", "geclaimd_op", "lease_tot", "created_at", "updated_at"].includes(k)) uit[k] = iso(w as number | null);
    else uit[k] = w;
  }
  return uit;
}

export function capaciteitUitRij(r: Record<string, unknown>): Capaciteit {
  const b = r.budget as { gelezen_op?: string; bureaus?: Record<string, number | null>; sleutel_over_usd?: number | null; sleutel_gelezen_op?: string; zonder_grens?: boolean } | null;
  return {
    plafond: getal(r.plafond), effectief: getal(r.effectief), afkoelen_tot: ms(r.afkoelen_tot), laatste_verhoging_op: ms(r.laatste_verhoging_op),
    overbelasting_bron: r.overbelasting_bron ? String(r.overbelasting_bron) : null,
    budget: b && ms(b.gelezen_op) !== null
      ? { gelezen_op: ms(b.gelezen_op)!, bureaus: b.bureaus ?? {}, sleutel_over_usd: b.sleutel_over_usd ?? null, ...(ms(b.sleutel_gelezen_op) !== null ? { sleutel_gelezen_op: ms(b.sleutel_gelezen_op)! } : {}), ...(b.zonder_grens === true ? { zonder_grens: true } : {}) }
      : null,
    budget_dicht_tot: ms(r.budget_dicht_tot), budget_reden: r.budget_reden ? String(r.budget_reden) : null, laatst_gevuld_op: ms(r.laatst_gevuld_op),
  };
}

