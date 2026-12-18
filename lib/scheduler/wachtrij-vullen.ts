// Van de due-beoordeling (lib/scheduler/due-lezen.ts) naar kandidaten voor de wachtrij (VulKandidaat). Puur.
//
// Per (klant, kanaal, cadans):
//   - due en in zijn venster (en na zijn nachtsync): gereed, met het venster van vandaag, als ook de spreiding
//     (lib/scheduler/spreiding.ts) het toelaat en, voor een Google-maandanalyse, er nog live-ruimte is
//     (LIVE_ANALYSE_PER_QUOTUMDAG in lib/sync/quotum.ts; anders `wacht` met reden google_live);
//   - due maar niet in zijn venster of nog wachtend op de sync: `wacht` met de VensterReden;
//   - niet due of sops uit: geen kandidaat, en de reeks telt als beoordeeld (een open rij vervalt);
//   - een onleesbare nachtstand: niets (geen kandidaat en de reeks niet beoordeeld: dicht bij twijfel, niets vervalt).

import { CHANNEL_CONFIG, ALLE_SOP_CHANNELS, ALLE_SOP_TYPES } from "@/lib/analysis/sop-channel-config";
import { LIVE_ANALYSE_OPERATIES_PER_MAANDRUN, LIVE_ANALYSE_PER_QUOTUMDAG } from "@/lib/sync/quotum";
import { AFRONDINGS_SECTIE } from "./sop-cadence";
import { spreidingStaatToe } from "./spreiding";
import {
  cyclusVoor, reeksSleutel, reserveringVoor, vensterVanTot,
  type VulKandidaat, type WachtrijItem, type WachtrijSoort,
} from "./wachtrij-kern";
import type { DueLezing } from "./due-lezen";
import type { Beoordeling } from "./wachtrij-verdeler";

export interface VullenOpties {
  nuMs: number;
  /** "Vandaag" in Amsterdam (lib/reporting-date.ts, today()): de datum van isSopDue en de routes. */
  vandaag: string;
  /** Operaties die de analyses deze quotumdag al live lazen, of null (onleesbaar: geen Google-maandrij in de rij). */
  liveGebruikt: number | null;
  p95: (soort: WachtrijSoort) => number | null;
}

/** Hoeveel Google-maandanalyses er deze quotumdag nog bij kunnen (de rijen in de rij en lopend tellen al mee). */
export function googleMaandRuimte(rijen: readonly WachtrijItem[], liveGebruikt: number | null): number {
  if (liveGebruikt === null) return 0;
  const vrij = Math.floor((LIVE_ANALYSE_PER_QUOTUMDAG - liveGebruikt) / LIVE_ANALYSE_OPERATIES_PER_MAANDRUN);
  const bezet = rijen.filter((r) => r.soort === "monthly" && r.channel === "google_ads" && (r.status === "rij" || r.status === "loopt")).length;
  return Math.max(0, vrij - bezet);
}

export function beoordeelVoorWachtrij(lezing: DueLezing, rijen: readonly WachtrijItem[], o: VullenOpties): Beoordeling {
  const kandidaten: VulKandidaat[] = [];
  const reeksen = new Set<string>();
  const nietGereed: Record<string, number> = {};
  let liveRuimte = googleMaandRuimte(rijen, o.liveGebruikt);
  const alInRij = new Set(rijen.filter((r) => r.status === "rij" || r.status === "loopt").map((r) => `${r.client_id}|${r.channel}|${r.soort}|${r.cyclus}`));

  for (const b of lezing.beoordelingen) {
    if (b.status === "sops_disabled") {
      for (const c of ALLE_SOP_CHANNELS) for (const s of ALLE_SOP_TYPES) reeksen.add(reeksSleutel({ client_id: b.clientId, channel: c, soort: s }));
      continue;
    }
    if (!b.channel || !b.cadence || b.status === "nachtstand_onleesbaar" || b.status === "tijd_op") continue;
    reeksen.add(reeksSleutel({ client_id: b.clientId, channel: b.channel, soort: b.cadence }));
    if (b.status === "not_due") continue;
    const lastRunDate = b.lastRunDate ?? null;
    const cyclus = cyclusVoor(b.cadence, { vandaag: o.vandaag, lastRunDate });
    let gereed = b.status === "due";
    let reden: string | null = gereed ? null : b.status;
    if (gereed && !spreidingStaatToe(b.cadence, b.clientId, lastRunDate, o.vandaag)) {
      gereed = false;
      reden = "spreiding";
    }
    if (gereed && b.cadence === "monthly" && b.channel === "google_ads" && !alInRij.has(`${b.clientId}|google_ads|monthly|${cyclus}`)) {
      if (liveRuimte <= 0) {
        gereed = false;
        reden = "google_live";
      } else {
        liveRuimte -= 1;
      }
    }
    if (!gereed && reden) nietGereed[reden] = (nietGereed[reden] ?? 0) + 1;
    kandidaten.push({
      client_id: b.clientId, agency_id: lezing.agencyVan.get(b.clientId) ?? null, soort: b.cadence, channel: b.channel,
      sop_type: CHANNEL_CONFIG[b.channel].sopTypeKey[b.cadence], afrond_sectie: AFRONDINGS_SECTIE, cyclus, gereed, reden,
      venster: vensterVanTot(b.channel, o.nuMs, lezing.tijdzoneVan.get(b.clientId) ?? null),
      reservering: reserveringVoor(b.cadence, o.p95(b.cadence)),
    });
  }
  return { kandidaten, reeksen, nietGereed };
}
