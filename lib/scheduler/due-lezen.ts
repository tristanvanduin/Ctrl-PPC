// Welke (klant, kanaal, cadans) due zijn en of ze nu mogen: de beoordelingslus die in app/api/cron/trigger-sops stond,
// eruit gehaald zodat het oude pad (synchroon, limit 1) en de wachtrij (lib/scheduler/wachtrij-verdeler.ts) DEZELFDE
// beslissing gebruiken. Een tweede beslisregel ernaast zou precies het verschil zijn dat niemand ziet tot een klant twee
// keer of nooit draait. lib/scheduler/__wachtrij_terugval_test.ts legt hem tegen de oude lus.
//
// De regels zelf veranderen niet: sops_enabled (magSopDraaien), de beschikbare kanalen, isSopDue op het afrondingsteken
// (section full), en per kanaal het venster (analyseVensterBesluit voor Google, kanaalVensterBesluit voor de andere). Wat
// verandert: de laatste afrondingen komen in één vraag (sop_laatste_afrondingen, migratie 145) in plaats van één per
// klant, kanaal en cadans; zonder 145 per item, zoals voorheen.
//
// GROOTTE (review 19 december 2026): PostgREST kapt elk antwoord stil af op max-rows (1000). De accounts en de laatste
// afrondingen worden daarom gepagineerd op een unieke volgorde (accounts op client_id en id; de RPC op client_id en
// sop_type, ORDER BY in de functie), de RPC per blok van AFRONDING_BLOK_KLANTEN klanten. Een afgekapte lezing liet een
// klant "nooit gedraaid" lijken: een betaalde run van iets dat niet due was (het oude pad controleert due alleen hier).
// Bij 2000 accounts: 2 pagina's accounts en 20 RPC-blokken van ~12-20 rijen per klant (1-2 pagina's elk). Boven
// MAX_PAGINA_RIJEN faalt de lezing hard.

import type { SupabaseClient } from "@supabase/supabase-js";
import { magSopDraaien } from "@/lib/tenancy/sop-dekking";
import { laadBeschikbareKanalen, ALLE_KANALEN, type Kanaal } from "@/lib/kanalen/beschikbaar";
import { CHANNEL_CONFIG, ALLE_SOP_TYPES, type SopChannel, type SopType } from "@/lib/analysis/sop-channel-config";
import { isSopDue, AFRONDINGS_SECTIE, type SopCadence } from "./sop-cadence";
import { analyseVensterBesluit, kanaalVensterBesluit, type VensterReden } from "./sop-venster";
import { leesNachtStand } from "@/lib/sync/nacht-stand-lezen";
import { leesKanaalStand, type KanaalStand } from "@/lib/sync/kanaal-stand-lezen";
import type { NachtKlantStand } from "@/lib/sync/nacht-tijdzone";
import type { SyncKanaal } from "@/lib/sync/kanaal-runs";
import { korteTechnischeRegel } from "@/lib/google-db/rustige-fout";
import { wijstOpOntbrekend } from "./wachtrij-db";

const PAGINA = 1000;
/** Meer rijen dan dit in één lezing: hard falen in plaats van stil afkappen. */
export const MAX_PAGINA_RIJEN = 200_000;
/** Zoveel klanten per aanroep van sop_laatste_afrondingen. */
export const AFRONDING_BLOK_KLANTEN = 100;

/** Alle pagina's van een lezing op een unieke volgorde. `haal(van, tot)` maakt elke keer een verse vraag met .range(). */
export async function allePaginas<T>(
  haal: (van: number, tot: number) => PromiseLike<{ data: unknown; error: { message?: string; code?: string } | null }>,
): Promise<{ rijen: T[]; fout: { message?: string; code?: string } | null }> {
  const rijen: T[] = [];
  for (let van = 0; ; van += PAGINA) {
    if (van >= MAX_PAGINA_RIJEN) return { rijen, fout: { message: `meer dan ${MAX_PAGINA_RIJEN} rijen; niet stil afgekapt` } };
    const { data, error } = await haal(van, van + PAGINA - 1);
    if (error) return { rijen, fout: error };
    const blok = (Array.isArray(data) ? data : []) as T[];
    rijen.push(...blok);
    if (blok.length < PAGINA) return { rijen, fout: null };
  }
}

export const KANAAL_NAAR_SOPCHANNEL: Record<Kanaal, SopChannel> = {
  google: "google_ads",
  meta: "meta_ads",
  linkedin: "linkedin_ads",
  microsoft: "microsoft_ads",
};

const SOPCHANNEL_NAAR_SYNCKANAAL: Record<Exclude<SopChannel, "google_ads">, SyncKanaal> = {
  meta_ads: "meta",
  linkedin_ads: "linkedin",
  microsoft_ads: "microsoft",
};

export type DueStatus = "due" | "not_due" | "sops_disabled" | "tijd_op" | VensterReden | "nachtstand_onleesbaar";

export interface DueBeoordeling {
  clientId: string;
  channel?: SopChannel;
  cadence?: SopType;
  status: DueStatus;
  tijdzone?: string;
  lokaalUur?: number;
  lastRunDate?: string | null;
  error?: string;
}

/** Wat de beoordeling leest; in productie Supabase (dueLezers), in de test een vaste set. */
export interface DueLezers {
  accounts(filter: { clientId?: string | null; agencyId?: string | null }): Promise<{ rijen: Array<{ client_id: string; agency_id: string | null }>; fout: unknown }>;
  magSop(clientId: string): Promise<boolean>;
  kanalen(clientId: string): Promise<Kanaal[]>;
  nacht(klanten: string[], nuMs: number): Promise<{ standen: Map<string, NachtKlantStand>; fout: string | null }>;
  kanaalStand(klanten: string[], nuMs: number): Promise<{ standen: KanaalStand; fout: string | null }>;
  /** De laatste analysis_date met het afrondingsteken per klant en sop_type ("klant|sop_type"). */
  laatsteAfrondingen(klanten: string[]): Promise<Map<string, string>>;
}

export interface DueLezing {
  klanten: string[];
  agencyVan: Map<string, string | null>;
  kanalenVan: Map<string, Kanaal[]>;
  tijdzoneVan: Map<string, string | null>;
  beoordelingen: DueBeoordeling[];
}

export interface DueOpties {
  clientFilter?: string | null;
  agencyFilter?: string | null;
  channelFilter?: SopChannel | null;
  cadenceFilter?: SopType | null;
  negeerVenster?: boolean;
  nuMs: number;
  /** Ook buiten het venster per cadans beoordelen (de wachtrij); het oude pad laat dat weg, zoals de oude lus. */
  perCadans?: boolean;
  /** Is de tijd op vóór deze klant (het oude pad): dan `tijd_op` en niets meer voor hem lezen. */
  tijdOp?: () => boolean;
}

/** De beoordeling, in de volgorde van de oude lus: klant (op id), kanaal (ALLE_KANALEN), cadans (ALLE_SOP_TYPES). */
export async function leesDue(lezers: DueLezers, o: DueOpties): Promise<DueLezing | { fout: unknown }> {
  const { rijen, fout } = await lezers.accounts({ clientId: o.clientFilter, agencyId: o.agencyFilter });
  if (fout) return { fout };
  const agencyVan = new Map<string, string | null>();
  for (const r of rijen) if (!agencyVan.has(r.client_id)) agencyVan.set(r.client_id, r.agency_id ?? null);
  const klanten = [...agencyVan.keys()].sort();
  const nacht = o.negeerVenster ? null : await lezers.nacht(klanten, o.nuMs);
  const kanaalStand = o.negeerVenster ? null : await lezers.kanaalStand(klanten, o.nuMs);
  const kanalenVan = new Map<string, Kanaal[]>();
  const tijdzoneVan = new Map<string, string | null>();
  // Per klant verzameld en daarna in de volgorde van de klanten: zo staat de lijst in de volgorde van de oude lus.
  const perKlant = new Map<string, DueBeoordeling[]>(klanten.map((k) => [k, []]));
  const beoordelingen = { push: (b: DueBeoordeling) => { perKlant.get(b.clientId)!.push(b); } };
  const now = new Date(o.nuMs);

  const actief: Array<{ clientId: string; kanalen: SopChannel[] }> = [];
  for (const clientId of klanten) {
    if (o.tijdOp?.()) {
      beoordelingen.push({ clientId, status: "tijd_op" });
      continue;
    }
    if (!(await lezers.magSop(clientId))) {
      beoordelingen.push({ clientId, status: "sops_disabled" });
      continue;
    }
    const kanalen = await lezers.kanalen(clientId);
    kanalenVan.set(clientId, kanalen);
    tijdzoneVan.set(clientId, nacht?.standen.get(clientId)?.tijdzone ?? null);
    actief.push({
      clientId,
      kanalen: ALLE_KANALEN.filter((k) => kanalen.includes(k)).map((k) => KANAAL_NAAR_SOPCHANNEL[k]).filter((c) => !o.channelFilter || c === o.channelFilter),
    });
  }
  let laatste: Map<string, string>;
  try {
    laatste = await lezers.laatsteAfrondingen(actief.map((a) => a.clientId));
  } catch (e) {
    return { fout: e };
  }

  for (const { clientId, kanalen } of actief) {
    for (const channel of kanalen) {
      const syncKanaal = channel === "google_ads" ? null : SOPCHANNEL_NAAR_SYNCKANAAL[channel];
      const laatsteKanaalRun = syncKanaal ? kanaalStand?.standen.get(clientId)?.[syncKanaal] ?? null : null;
      if (nacht && kanaalStand) {
        const f = syncKanaal ? kanaalStand.fout : nacht.fout;
        if (f) {
          beoordelingen.push({ clientId, channel, status: "nachtstand_onleesbaar", error: korteTechnischeRegel(f) });
          continue;
        }
        const venster = syncKanaal
          ? kanaalVensterBesluit(o.nuMs, laatsteKanaalRun, "weekly")
          : analyseVensterBesluit(o.nuMs, nacht.standen.get(clientId));
        if (!venster.mag && (!syncKanaal || venster.reden === "buiten_venster")) {
          if (!o.perCadans) {
            beoordelingen.push({ clientId, channel, status: venster.reden, tijdzone: venster.tijdzone, lokaalUur: venster.lokaalUur });
            continue;
          }
          // De wachtrij wil per cadans weten of hij due is, ook buiten het venster (dan `wacht` met de reden).
          for (const cadence of ALLE_SOP_TYPES.filter((c) => !o.cadenceFilter || c === o.cadenceFilter)) {
            const lastRunDate = laatste.get(`${clientId}|${CHANNEL_CONFIG[channel].sopTypeKey[cadence]}`) ?? null;
            const due = isSopDue(cadence as SopCadence, lastRunDate, now);
            beoordelingen.push({ clientId, channel, cadence, status: due ? venster.reden : "not_due", tijdzone: venster.tijdzone, lokaalUur: venster.lokaalUur, lastRunDate });
          }
          continue;
        }
      }
      for (const cadence of ALLE_SOP_TYPES.filter((c) => !o.cadenceFilter || c === o.cadenceFilter)) {
        const sopTypeKey = CHANNEL_CONFIG[channel].sopTypeKey[cadence];
        const lastRunDate = laatste.get(`${clientId}|${sopTypeKey}`) ?? null;
        if (!isSopDue(cadence as SopCadence, lastRunDate, now)) {
          beoordelingen.push({ clientId, channel, cadence, status: "not_due", lastRunDate });
          continue;
        }
        if (syncKanaal && kanaalStand) {
          const v = kanaalVensterBesluit(o.nuMs, laatsteKanaalRun, cadence as SopCadence);
          if (!v.mag) {
            beoordelingen.push({ clientId, channel, cadence, status: v.reden, tijdzone: v.tijdzone, lokaalUur: v.lokaalUur, lastRunDate });
            continue;
          }
        }
        beoordelingen.push({ clientId, channel, cadence, status: "due", lastRunDate });
      }
    }
  }
  return { klanten, agencyVan, kanalenVan, tijdzoneVan, beoordelingen: klanten.flatMap((k) => perKlant.get(k)!) };
}

/** De lezers op Supabase. De laatste afrondingen in één vraag (145), anders per klant en sop_type zoals de oude lus. */
export function dueLezers(supabase: SupabaseClient): DueLezers {
  return {
    async accounts(f) {
      const { rijen, fout } = await allePaginas<{ client_id: string; agency_id: string | null }>((van, tot) => {
        let vraag = supabase.from("accounts").select("client_id, agency_id");
        if (f.clientId) vraag = vraag.eq("client_id", f.clientId);
        if (f.agencyId) vraag = vraag.eq("agency_id", f.agencyId);
        return vraag.order("client_id", { ascending: true }).order("id", { ascending: true }).range(van, tot);
      });
      return { rijen, fout };
    },
    magSop: (clientId) => magSopDraaien(supabase, clientId),
    // "as never": zie de oude lus (laadBeschikbareKanalen's structurele type is te diep voor een volle client).
    kanalen: (clientId) => laadBeschikbareKanalen(supabase as never, clientId),
    nacht: (klanten, nuMs) => leesNachtStand(supabase, klanten, nuMs),
    kanaalStand: (klanten, nuMs) => leesKanaalStand(supabase, klanten, nuMs),
    async laatsteAfrondingen(klanten) {
      const uit = new Map<string, string>();
      if (klanten.length === 0) return uit;
      let error: { message?: string; code?: string } | null = null;
      for (let i = 0; i < klanten.length && !error; i += AFRONDING_BLOK_KLANTEN) {
        const blok = klanten.slice(i, i + AFRONDING_BLOK_KLANTEN);
        const r = await allePaginas<{ client_id: string; sop_type: string; laatste: string | null }>(
          (van, tot) => supabase.rpc("sop_laatste_afrondingen", { p_client_ids: blok }).range(van, tot),
        );
        error = r.fout;
        for (const rij of r.rijen) if (rij.laatste) uit.set(`${rij.client_id}|${rij.sop_type}`, String(rij.laatste).slice(0, 10));
      }
      if (!error) return uit;
      // Zonder 145: per item, zoals de oude lus. Een andere fout: NIET met een halve kaart doorgaan (een klant zou
      // "nooit gedraaid" lijken), maar gooien; leesDue en de verdeler melden hem.
      if (!wijstOpOntbrekend(error)) throw new Error(`sop_laatste_afrondingen faalde: ${error.message ?? "onbekend"}`);
      uit.clear();
      // Zonder 145: per klant en sop_type, precies de vraag van de oude lus.
      for (const clientId of klanten) {
        for (const channel of Object.keys(CHANNEL_CONFIG) as SopChannel[]) {
          for (const cadence of ALLE_SOP_TYPES) {
            const sopType = CHANNEL_CONFIG[channel].sopTypeKey[cadence];
            const { data: rij } = await supabase.from("sop_analysis_output").select("analysis_date")
              .eq("client_id", clientId).eq("sop_type", sopType).eq("section", AFRONDINGS_SECTIE)
              .order("analysis_date", { ascending: false }).limit(1).maybeSingle();
            const d = (rij as { analysis_date?: string } | null)?.analysis_date;
            if (d) uit.set(`${clientId}|${sopType}`, d);
          }
        }
      }
      return uit;
    },
  };
}
