// De eerstvolgende beurseditie van een klant, voor regel 3 van het sjabloonvoorstel.
//
// Apart van lib/benchmark/sjabloon-voorstel.ts zodat dat bestand zonder datumlogica blijft: de
// cadansregels (een jaarlijkse beurs zonder ingevulde volgende datum) staan in
// lib/fair/fair-weeks.ts, en een tweede lezing van rai_events zou daar vroeg of laat van afwijken.
// Zonder nasleep: een beurs die net geweest is, maakt van een klant geen beursklant.

import { selectUpcomingEdition, type FairEventCfg } from "@/lib/fair/fair-weeks";
import type { BeursEditie } from "@/lib/benchmark/sjabloon-voorstel";

const DATUM = new Intl.DateTimeFormat("nl-NL", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export function aankomendeBeurs(raiEvents: unknown, vandaag: string): BeursEditie | null {
  const events = (raiEvents as { events?: unknown } | null)?.events;
  if (!Array.isArray(events) || events.length === 0) return null;
  const editie = selectUpcomingEdition(events as FairEventCfg[], vandaag);
  if (!editie) return null;
  const d = new Date(`${editie.fairDate}T00:00:00Z`);
  const datum = Number.isNaN(d.getTime()) ? editie.fairDate : DATUM.format(d).replace(/\.$/, "");
  return { naam: editie.eventName || editie.abbrev || "beurs", datum };
}
