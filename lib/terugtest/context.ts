// De staat van één terugtestrun, per verzoek geïsoleerd met AsyncLocalStorage. Zie docs/terugtest.md.
//
// Bij het laden registreert deze module twee bronnen: de dagbron van lib/reporting-date.ts (today()
// en analyseNu() geven dan de peildatum) en de terugtestbron van lib/terugtest/actief.ts (de
// live-vangnetten en de budgetrem). Twee gelijktijdige verzoeken (een gewone run en een terugtest,
// of twee terugtests met een andere peildatum) zien elk hun eigen klok.

import { AsyncLocalStorage } from "node:async_hooks";
import { zetDagBron } from "@/lib/reporting-date";
import { zetTerugtestBron, TerugtestBudgetFout, type ActieveTerugtest } from "./actief";
import { tijdgrenzen, type Tijdgrenzen } from "./tijdgrens";

export type Cadans = "weekly" | "biweekly" | "monthly";

export interface Opvang {
  tabel: string;
  actie: "insert" | "upsert" | "update" | "delete";
  rijen: Array<Record<string, unknown>> | null;
  filters: Array<[string, unknown[]]>;
  op: string;
}

export interface TerugtestContext {
  peildatum: string;
  cadans: Cadans;
  clientId: string;
  jobId: string;
  grenzen: Tijdgrenzen;
  gestartOp: string;
  maxEuro: number | null;
  opvang: Opvang[];
  meldingen: string[];
  geweigerd: string[];
  toegepast: Record<string, string>;
  gelezen: Record<string, number>;
  kosten: { eur: number; aanroepen: number; schattingen: number };
  /** Lopende llm_usage-inserts (fire-and-forget in runStep): vóór het wegschrijven afwachten. */
  lopend: Array<Promise<unknown>>;
}

export function nieuweTerugtest(o: { peildatum: string; cadans: Cadans; clientId: string; jobId: string; maxEuro?: number | null }): TerugtestContext {
  return {
    peildatum: o.peildatum,
    cadans: o.cadans,
    clientId: o.clientId,
    jobId: o.jobId,
    grenzen: tijdgrenzen(o.peildatum),
    gestartOp: new Date().toISOString(),
    maxEuro: o.maxEuro ?? null,
    opvang: [],
    meldingen: [],
    geweigerd: [],
    toegepast: {},
    gelezen: {},
    kosten: { eur: 0, aanroepen: 0, schattingen: 0 },
    lopend: [],
  };
}

const opslag = new AsyncLocalStorage<TerugtestContext>();

export function metTerugtest<T>(ctx: TerugtestContext, fn: () => T): T {
  return opslag.run(ctx, fn);
}

export function lopendeTerugtest(): TerugtestContext | null {
  return opslag.getStore() ?? null;
}

export function meld(ctx: TerugtestContext, tekst: string): void {
  if (!ctx.meldingen.includes(tekst)) ctx.meldingen.push(tekst);
}

function alsActief(ctx: TerugtestContext): ActieveTerugtest {
  return {
    peildatum: ctx.peildatum,
    meld: (t) => meld(ctx, t),
    weiger: (t) => { if (!ctx.geweigerd.includes(t)) ctx.geweigerd.push(t); },
    voorModelaanroep: () => {
      if (ctx.maxEuro !== null && ctx.kosten.eur >= ctx.maxEuro) {
        const tekst = `Terugtest gestopt vóór de volgende modelaanroep: besteed € ${ctx.kosten.eur.toFixed(4)} >= max_euro € ${ctx.maxEuro}.`;
        meld(ctx, tekst);
        throw new TerugtestBudgetFout(tekst);
      }
    },
  };
}

zetDagBron(() => lopendeTerugtest()?.peildatum ?? null);
zetTerugtestBron(() => {
  const ctx = lopendeTerugtest();
  return ctx ? alsActief(ctx) : null;
});
