// De herstelknop van de dashboard-indelingen: "Eerdere versie terugzetten" in de editor op het
// Overzicht (besluit eigenaar 7 december 2026; ontwerp docs/ontwerp-dashboard-indelingen.md: "Elke
// opgeslagen versie wordt onzichtbaar bewaard, zodat er later een herstelknop bij kan").
//
// ── WAT HIJ DOET ────────────────────────────────────────────────────────────
//
// De editor toont de laatste MAX_VERSIES (20) versies van DEZE klant, of bij het doel "Als
// bureaustandaard" die van het bureau, de nieuwste eerst: wanneer, door wie (alleen een collega die nu
// een bureau met de vrager deelt, of "jij"), het sjabloon en het aantal blokken. Bekijken laadt een
// versie als concept: het Overzicht toont hem meteen als live voorbeeld, net als elke andere wijziging
// in de editor, en er is nog niets opgeslagen. Pas Opslaan (klant) of Proefrun en Bevestigen
// (bureaustandaard) zet hem terug.
//
// ── TERUGZETTEN IS GEWOON OPSLAAN ───────────────────────────────────────────
//
// Er is GEEN herstelroute op versie-id. Terugzetten loopt door de bestaande POST /api/indeling/sjabloon
// en POST /api/indeling/bureau, en die schrijven een NIEUWE rij (dashboard_indelingen is alleen
// toevoegen, migratie 119). Zo zijn het recht, de scope, de bureaugrens, het pakket (Growth+), de
// validator en "nooit overschrijven" per constructie precies die van opslaan: dezelfde code, geen
// kopie die kan afwijken. De geschiedenis blijft compleet: de teruggezette versie staat er daarna nog,
// met daarboven de nieuwe met dezelfde inhoud.
//
// Dus ook het pakket precies als opslaan: een versie met ALLEEN een sjabloon (blokken null) gaat zonder
// pakketcontrole door POST /api/indeling/sjabloon, want een sjabloon kiezen mag iedereen met
// settings:write, ook op Basis. Geen gat: dat kon zonder herstelknop al, en de versielijst zelf is
// Growth+ (versies-server.ts). Eigen blokken terugzetten toetst de route wel op Growth+.
//
// De enige nieuwe route leest: GET /api/indeling/versies (app/api/indeling/versies/route.ts, met de
// toetsen in lib/indeling/versies-server.ts). Hij eist settings:write, ook om te lezen, en Growth+.
//
// ── EEN OUDE VERSIE DIE NIET MEER GELDT ─────────────────────────────────────
//
// Een versie kan ouder zijn dan de huidige catalogus of validator (een blok dat vervallen is, een
// metric die het blok niet meer kent). herstelVersie schoont hem op MET een melding per ingreep en
// laat het resultaat daarna altijd door valideerIndeling gaan, dezelfde validator als opslaan. Haalt
// hij die niet (de standaard zonder Kanaaltotalen, Doel en Jaarprognose met verschillende metrics),
// dan is hij niet terug te zetten: geen knop, wel de reden. Ontbrekende blokken zelf toevoegen of een
// metric kiezen zou een indeling verzinnen die nooit iemand koos. De editor toetst de herstelde
// indeling nog eens (conceptUitVersie), en Opslaan en de routes daarna weer: nooit iets kapots opslaan.
//
// Dit bestand is zuiver en browserveilig: de editor en de server lezen dezelfde regels. De UI-staat
// (de lijst, het voorbeeld, de teksten) staat in lib/indeling/editor-staat.ts.

import { isSjabloonId, type SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { REPORTING_TIMEZONE } from "@/lib/reporting-date";
import { BLOK_CATALOGUS, MAX_BLOKKEN, isBlokId, isBlokMetric, kiesbareMetrics, type BlokMetric } from "./catalogus";
import type { BlokInstelling, DashboardIndeling } from "./sjablonen";
import { blokIdVan, valideerIndeling } from "./valideer";

/** Hoeveel versies de editor toont. Oudere blijven bewaard. */
export const MAX_VERSIES = 20;

/** Van wie de lijst is: deze klant, of de bureaustandaard van zijn bureau. */
export type VersieDoel = "klant" | "bureau";

export type Herstel =
  | { ok: true; indeling: DashboardIndeling; meldingen: string[] }
  | { ok: false; fout: string };

export interface IndelingVersie {
  id: string;
  versie: number;
  /** created_at van de rij. */
  opgeslagenOp: string | null;
  /** De weergavenaam van wie opsloeg: alleen als die nu een bureau met de vrager deelt (zie versies-server.ts). */
  door: string | null;
  /** De vrager zelf sloeg hem op. */
  doorJij: boolean;
  /** De nieuwste rij van de lijst: wat nu geldt (dezelfde rij als leesKeuzes of leesBureaustandaarden kiest). */
  actief: boolean;
  /** Een volg-rij (blokken = []): "geen keuze meer", zie lib/indeling/keuze-opslag.ts. */
  volgen: boolean;
  /** Bij `volgen` betekenisloos ("standaard"); de UI toont het dan niet. */
  sjabloon: SjabloonId;
  /** Lengte van de opgeslagen lijst; null bij blokken null (alleen het sjabloon). */
  aantalOpgeslagen: number | null;
  /** null bij `volgen`. */
  herstel: Herstel | null;
}

export interface VersiesAntwoord {
  doel: VersieDoel;
  versies: IndelingVersie[];
  /** false: de tabel dashboard_indelingen ontbreekt, er is geen geschiedenis. */
  geschiedenis: boolean;
  /** Er zijn oudere versies dan de lijst toont. */
  meer: boolean;
}

/** De velden die een blok in de objectvorm mag hebben (lib/indeling/valideer.ts). */
const BLOKVELDEN = new Set(["id", "voorKlant", "metric"]);

/**
 * Een opgeslagen versie terug naar een indeling die nu geldig is, met een melding per ingreep. Zie de
 * kop. Een geldige versie die de app zelf schreef, komt ongewijzigd en zonder meldingen terug.
 */
export function herstelVersie(sjabloon: unknown, blokken: unknown): Herstel {
  if (!isSjabloonId(sjabloon)) return { ok: false, fout: `het sjabloon ${String(sjabloon)} bestaat niet meer` };
  if (!Array.isArray(blokken)) {
    const v = valideerIndeling({ sjabloon, blokken: null });
    return v.ok ? { ok: true, indeling: v.indeling, meldingen: [] } : { ok: false, fout: v.fout };
  }
  const meldingen: string[] = [];
  const schoon: BlokInstelling[] = [];
  let teVeel = false;
  for (const ruw of blokken) {
    const id = blokIdVan(ruw);
    if (!isBlokId(id)) {
      meldingen.push(id ? `het blok "${id}" bestaat niet meer en is weggelaten` : "een blok zonder naam is weggelaten");
      continue;
    }
    const naam = BLOK_CATALOGUS[id].naam;
    if (schoon.some((b) => b.id === id)) { meldingen.push(`${naam} stond er twee keer in; één keer gehouden`); continue; }
    if (schoon.length >= MAX_BLOKKEN) {
      if (!teVeel) meldingen.push(`meer dan ${MAX_BLOKKEN} blokken; de rest is weggelaten`);
      teVeel = true;
      continue;
    }
    // Zelf opgebouwd (en niet via alsInstelling in valideer.ts): elke ingreep krijgt een eigen melding.
    // De volgorde van de velden is die van alsInstelling (id, voorKlant, metric), zodat een geldige
    // versie letterlijk dezelfde indeling oplevert als de validator.
    let voorKlant: boolean | undefined;
    let metric: BlokMetric | undefined;
    if (ruw && typeof ruw === "object") {
      const o = ruw as Record<string, unknown>;
      if (o.voorKlant !== undefined) {
        if (typeof o.voorKlant === "boolean") voorKlant = o.voorKlant;
        else meldingen.push(`de zichtbaarheid van ${naam} was onleesbaar; weer de standaard`);
      }
      if (o.metric !== undefined) {
        if (isBlokMetric(o.metric) && kiesbareMetrics(id).includes(o.metric)) metric = o.metric;
        else meldingen.push(`de metric "${String(o.metric)}" van ${naam} bestaat niet meer; weer de standaard`);
      }
      if (Object.keys(o).some((k) => !BLOKVELDEN.has(k))) meldingen.push(`${naam} had een instelling die niet meer bestaat; die is weggelaten`);
    }
    const b: BlokInstelling = { id };
    if (voorKlant !== undefined) b.voorKlant = voorKlant;
    if (metric !== undefined) b.metric = metric;
    schoon.push(b);
  }
  if (schoon.length === 0) return { ok: false, fout: "geen van de blokken bestaat nog" };
  // Altijd door de validator van opslaan: wat hier ok is, slaat de route ook op.
  const v = valideerIndeling({ sjabloon, blokken: schoon });
  if (!v.ok) return { ok: false, fout: v.fout };
  return { ok: true, indeling: v.indeling, meldingen };
}

const DATUM = new Intl.DateTimeFormat("nl-NL", {
  timeZone: REPORTING_TIMEZONE, day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit",
});

/** "3 dec 2026, 14:05" in Amsterdamse tijd; "onbekend tijdstip" zonder (geldig) tijdstip. */
export function datumVanVersie(iso: string | null): string {
  if (!iso) return "onbekend tijdstip";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "onbekend tijdstip" : DATUM.format(d);
}

/** "1 blok" of "{n} blokken". */
export function aantalBlokkenTekst(n: number): string {
  return n === 1 ? "1 blok" : `${n} blokken`;
}
