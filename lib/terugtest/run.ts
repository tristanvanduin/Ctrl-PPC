// Eén terugtestrun: de context opzetten, de analyse met de terugtestclient draaien, en de uitvoer
// als bestand op deze machine wegschrijven. Zie docs/terugtest.md.
//
// Er komt NIETS in wat een klant of bureau ziet: elke schrijfactie wordt opgevangen
// (lib/terugtest/client.ts), behalve het verbruik in llm_usage (echt geld, telt in het plafond).
// De uitvoer staat in TERUGTEST_MAP (standaard ./terugtest-uitvoer, in .gitignore).

import type { SupabaseClient } from "@supabase/supabase-js";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { today } from "@/lib/reporting-date";
import { actieveTerugtest } from "./actief";
import { maakTerugtestClient } from "./client";
import { metTerugtest, nieuweTerugtest, type Cadans, type Opvang, type TerugtestContext } from "./context";
import { KLANT_PATROON } from "./peildatum";
import type { Tijdgrenzen } from "./tijdgrens";

export interface TerugtestUitvoer {
  versie: 1;
  klant: string;
  peildatum: string;
  cadans: Cadans;
  kanaal: "google_ads";
  jobId: string;
  gestartOp: string;
  klaarOp: string;
  httpStatus: number;
  grenzen: Tijdgrenzen;
  maxEuro: number | null;
  kosten: { eur: number; aanroepen: number; schattingen: number };
  meldingen: string[];
  geweigerd: string[];
  toegepast: Record<string, string>;
  gelezen: Record<string, number>;
  opgevangen: Opvang[];
  analyse: Record<string, unknown>;
  bestand?: string;
  bestandFout?: string;
}

export function terugtestMap(): string {
  return process.env.TERUGTEST_MAP ?? join(process.cwd(), "terugtest-uitvoer");
}

/** Het pad van het uitvoerbestand; gooit als het buiten de map zou vallen. */
export function uitvoerPad(map: string, klant: string, peildatum: string, cadans: string, jobId: string): string {
  if (!KLANT_PATROON.test(klant) || !/^[A-Za-z0-9-]{1,80}$/.test(jobId) || !/^\d{4}-\d{2}-\d{2}$/.test(peildatum)) {
    throw new Error("ongeldig bestandspad voor de terugtest");
  }
  const basis = resolve(map);
  const pad = resolve(basis, klant, `${peildatum}_${cadans}_${jobId}.json`);
  if (!pad.startsWith(basis + sep)) throw new Error("bestandspad valt buiten de terugtestmap");
  return pad;
}

/** Wacht tot alles wat de run nog had lopen (fire-and-forget verbruik) klaar is. */
async function wachtOpLopend(ctx: TerugtestContext): Promise<void> {
  let gezien = 0;
  for (let ronde = 0; ronde < 20; ronde += 1) {
    await new Promise((r) => setImmediate(r));
    if (ctx.lopend.length === gezien) return;
    const nieuw = ctx.lopend.slice(gezien);
    gezien = ctx.lopend.length;
    await Promise.allSettled(nieuw);
  }
}

export async function draaiTerugtest(o: {
  supabase: SupabaseClient;
  peildatum: string;
  cadans: Cadans;
  clientId: string;
  jobId: string;
  maxEuro?: number | null;
  voerUit: (db: SupabaseClient) => Promise<Response>;
  schrijfBestand?: (pad: string, inhoud: string) => Promise<void>;
}): Promise<Response> {
  const ctx = nieuweTerugtest({ peildatum: o.peildatum, cadans: o.cadans, clientId: o.clientId, jobId: o.jobId, maxEuro: o.maxEuro });

  const antwoord = await metTerugtest(ctx, async (): Promise<Response> => {
    // Faalt dicht: zonder geregistreerde bronnen zou de run op de echte klok en zonder vangnetten
    // draaien (lib/terugtest/actief.ts).
    if (actieveTerugtest()?.peildatum !== o.peildatum || today() !== o.peildatum) {
      return Response.json({ error: "Terugtest niet gestart: de klok of het vangnet volgt de peildatum niet." }, { status: 500 });
    }
    try {
      return await o.voerUit(maakTerugtestClient(o.supabase, ctx));
    } catch (e) {
      const tekst = e instanceof Error ? e.message : String(e);
      ctx.meldingen.push(`Run afgebroken: ${tekst}`);
      return Response.json({ error: tekst }, { status: 500 });
    } finally {
      await wachtOpLopend(ctx);
    }
  });

  const analyse = (await antwoord.json().catch(() => ({}))) as Record<string, unknown>;
  const uitvoer: TerugtestUitvoer = {
    versie: 1,
    klant: o.clientId,
    peildatum: o.peildatum,
    cadans: o.cadans,
    kanaal: "google_ads",
    jobId: o.jobId,
    gestartOp: ctx.gestartOp,
    klaarOp: new Date().toISOString(),
    httpStatus: antwoord.status,
    grenzen: ctx.grenzen,
    maxEuro: ctx.maxEuro,
    kosten: { ...ctx.kosten },
    meldingen: [...ctx.meldingen],
    geweigerd: [...ctx.geweigerd],
    toegepast: { ...ctx.toegepast },
    gelezen: { ...ctx.gelezen },
    opgevangen: [...ctx.opvang],
    analyse,
  };

  const schrijf = o.schrijfBestand ?? (async (pad: string, inhoud: string) => {
    await mkdir(join(pad, ".."), { recursive: true });
    await writeFile(pad, inhoud, "utf8");
  });
  try {
    const pad = uitvoerPad(terugtestMap(), o.clientId, o.peildatum, o.cadans, o.jobId);
    await schrijf(pad, JSON.stringify(uitvoer, null, 2));
    uitvoer.bestand = pad;
  } catch (e) {
    uitvoer.bestandFout = e instanceof Error ? e.message : String(e);
  }
  return Response.json(uitvoer, { status: antwoord.status });
}
