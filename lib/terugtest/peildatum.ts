// Het verzoek van een terugtest lezen en toetsen. Puur. Zie docs/terugtest.md.

import { addDays } from "@/lib/reporting-date";
import { isToetsKlantId } from "@/lib/demo/projectie-opruimen";

export const PEILDATUM_FOUT = "peildatum moet een datum zijn als JJJJ-MM-DD";
export const PEILDATUM_TOEKOMST = "peildatum moet in het verleden liggen (uiterlijk gisteren)";

/** Alleen dit patroon komt in een bestandspad. */
export const KLANT_PATROON = /^[A-Za-z0-9_-]{1,80}$/;

export function leesPeildatum(body: unknown, vandaag: string): { peildatum: string | null; fout: string | null } {
  const b = (body ?? {}) as Record<string, unknown>;
  if (!("peildatum" in b) || b.peildatum === undefined || b.peildatum === null) return { peildatum: null, fout: null };
  const p = b.peildatum;
  if (typeof p !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p) || addDays(p, 0) !== p) return { peildatum: null, fout: PEILDATUM_FOUT };
  if (p >= vandaag) return { peildatum: null, fout: PEILDATUM_TOEKOMST };
  return { peildatum: p, fout: null };
}

/** max_euro uit de body: optioneel, een getal groter dan 0. */
export function leesMaxEuro(body: unknown): { maxEuro: number | null; fout: string | null } {
  const v = ((body ?? {}) as Record<string, unknown>).max_euro;
  if (v === undefined || v === null) return { maxEuro: null, fout: null };
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return { maxEuro: null, fout: "max_euro moet een getal groter dan 0 zijn" };
  return { maxEuro: v, fout: null };
}

export interface Weigering {
  status: 400 | 403;
  tekst: string;
}

/** Waarom een terugtest niet mag draaien, of null. De volgorde telt: VERCEL eerst. */
export function terugtestWeigering(o: {
  kanaal: string;
  automatisch: boolean;
  vastleggen: boolean;
  clientId: string;
  /** body.job_id: een terugtest kiest zijn eigen id (het komt in een bestandspad). */
  jobIdUitBody?: unknown;
  env: Record<string, string | undefined>;
}): Weigering | null {
  if (o.env.VERCEL || o.env.VERCEL_ENV) {
    return { status: 403, tekst: "Een terugtest draait alleen lokaal. Haal VERCEL en VERCEL_ENV uit .env.local (zie AGENTS.md)." };
  }
  if (o.kanaal !== "google_ads") return { status: 400, tekst: "Een terugtest kan alleen voor Google (google_ads)." };
  if (o.automatisch) return { status: 400, tekst: "Een terugtest is nooit een geplande run." };
  if (o.vastleggen) return { status: 400, tekst: "Een terugtest legt geen fixtures vast." };
  if (isToetsKlantId(o.clientId)) return { status: 400, tekst: "De toetsset draait niet als terugtest (zie AGENTS.md, toetsset)." };
  if (!KLANT_PATROON.test(o.clientId)) return { status: 400, tekst: "Ongeldig client_id voor een terugtest." };
  if (o.jobIdUitBody !== undefined && o.jobIdUitBody !== null && o.jobIdUitBody !== "") {
    return { status: 400, tekst: "Een terugtest kiest zijn eigen job_id; laat job_id weg." };
  }
  return null;
}
