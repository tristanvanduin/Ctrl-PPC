// De rekenregels van de editor op het Overzicht (fase 4), zonder React: wat er in de lijst staat, wat
// in de galerij, wat er weg mag en wat er opgeslagen wordt. De component (components/dashboard/
// indeling-editor.tsx) tekent alleen; zo zijn de regels te toetsen zonder iets te mounten.

import { BLOK_CATALOGUS, BLOK_IDS, GEDEELDE_REEKS, MAX_BLOKKEN, OMZET_METRICS, blokkenMetData, kiesbareMetrics, type BlokContext, type BlokId, type BlokMetric, type Weergave } from "./catalogus";
import { instellingenVanIndeling, sjabloonBlokken, voorKlantVan, type BlokInstelling, type DashboardIndeling } from "./sjablonen";
import { VERGRENDELD_IN_STANDAARD } from "./valideer";
import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { Kanaaltaal } from "./kanaaltaal";

export interface Concept {
  sjabloon: SjabloonId;
  blokken: BlokInstelling[];
  /** Afwijkend van het sjabloon. Zo niet, dan slaat de editor alleen de sjabloonkeuze op (blokken null). */
  aangepast: boolean;
  /**
   * De klant volgt (de bureaustandaard of de productstandaard) en er is nog niets veranderd. Dan
   * schrijft Opslaan NIETS: met de blokken van het bureau als eigen blokken volgde hij het bureau
   * niet meer, en met alleen het sjabloon werd het een vaste sjabloonkeuze. Elke wijziging zet dit uit.
   */
  volgt: boolean;
}

/**
 * Het concept waarmee de editor opent: wat er nu staat. `volgt`: er is geen eigen keuze (de bron is de
 * bureaustandaard of de productstandaard), en dan is "wat er staat" niet iets van de klant zelf.
 */
export function beginConcept(i: DashboardIndeling, weergave: Weergave, volgt = false): Concept {
  return { sjabloon: i.sjabloon, blokken: instellingenVanIndeling(i, weergave), aangepast: i.blokken !== null, volgt };
}

/** Een sjabloonchip: de lijst van dat sjabloon, zonder eigen afwijkingen. */
export function kiesSjabloon(sjabloon: SjabloonId, weergave: Weergave): Concept {
  return { sjabloon, blokken: sjabloonBlokken(sjabloon, weergave).map((id) => ({ id })), aangepast: false, volgt: false };
}

/**
 * Een AI-voorstel (fase 8) als concept: alleen het sjabloon (zoals een chip), of eigen blokken. Wordt
 * nooit opgeslagen zonder Opslaan: dit gaat alleen naar het live voorbeeld, net als elke wijziging.
 *
 * Een metric die de editor in deze `taal` niet aanbiedt (metricsVoorKlant: in de leads- of
 * conversietaal geen omzet of ROAS) valt weg. Anders stond hij in het concept terwijl de keuzelijst
 * "Standaard" toonde, en schreef Opslaan een metric die de gebruiker niet zag. De server schoont al op
 * revenue_signal; de taal hangt hier ook af van de opgeslagen keuze en oudere maanden.
 */
export function conceptUitVoorstel(sjabloon: SjabloonId, blokken: readonly BlokInstelling[] | null, weergave: Weergave, taal: Kanaaltaal): Concept {
  if (!blokken || blokken.length === 0) return kiesSjabloon(sjabloon, weergave);
  const schoon = blokken.map((b) => {
    const kopie: BlokInstelling = { ...b };
    if (kopie.metric !== undefined && !metricsVoorKlant(kopie.id, taal).includes(kopie.metric)) delete kopie.metric;
    return kopie;
  });
  return { sjabloon, blokken: schoon, aangepast: true, volgt: false };
}

/** Wat Opslaan doet: niets (een volger die niets veranderde) of deze indeling als keuze. */
export type OpslagActie = { soort: "niets" } | { soort: "keuze"; indeling: DashboardIndeling };

export function opslagActie(c: Concept): OpslagActie {
  return c.volgt ? { soort: "niets" } : { soort: "keuze", indeling: conceptAlsIndeling(c) };
}

/** De indeling die het concept is: wat het Overzicht als voorbeeld toont en wat opgeslagen wordt. */
export function conceptAlsIndeling(c: Concept): DashboardIndeling {
  return { sjabloon: c.sjabloon, blokken: c.aangepast ? c.blokken.map((b) => ({ ...b })) : null };
}

/** Mag dit blok niet weg (en niet verborgen) in dit sjabloon? De merktekens van de cijfercontrole. */
export function isVast(sjabloon: SjabloonId, id: BlokId): boolean {
  return sjabloon === "standaard" && VERGRENDELD_IN_STANDAARD.includes(id);
}

/** Verplaats een blok; buiten de lijst doet niets. Voor slepen en voor de knoppen omhoog en omlaag. */
export function verplaats(c: Concept, van: number, naar: number): Concept {
  if (van === naar || van < 0 || naar < 0 || van >= c.blokken.length || naar >= c.blokken.length) return c;
  const lijst = [...c.blokken];
  const [b] = lijst.splice(van, 1);
  lijst.splice(naar, 0, b);
  return { ...c, blokken: lijst, aangepast: true, volgt: false };
}

export function haalWeg(c: Concept, id: BlokId): Concept {
  if (isVast(c.sjabloon, id)) return c;
  return { ...c, blokken: c.blokken.filter((b) => b.id !== id), aangepast: true, volgt: false };
}

export function voegToe(c: Concept, id: BlokId): Concept {
  if (c.blokken.some((b) => b.id === id) || c.blokken.length >= MAX_BLOKKEN) return c;
  return { ...c, blokken: [...c.blokken, { id }], aangepast: true, volgt: false };
}

/** Het oog: zichtbaar voor de klant of niet. Een vast blok blijft zichtbaar. */
export function zetVoorKlant(c: Concept, id: BlokId, voorKlant: boolean): Concept {
  if (isVast(c.sjabloon, id) && !voorKlant) return c;
  return { ...c, blokken: c.blokken.map((b) => (b.id === id ? { ...b, voorKlant } : b)), aangepast: true, volgt: false };
}

/**
 * Een metric kiezen; null = de standaard van het blok. Alleen uit de lijst van de catalogus. Bij een
 * blok met een gedeelde reeks (Doel en Jaarprognose, GEDEELDE_REEKS) gaat het andere mee: dezelfde
 * metric als het die kent, anders "Standaard". Zo kan de editor geen twee keuzes maken die de
 * tekening niet allebei kan volgen.
 */
export function zetMetric(c: Concept, id: BlokId, metric: BlokMetric | null): Concept {
  if (metric !== null && !kiesbareMetrics(id).includes(metric)) return c;
  const samen = GEDEELDE_REEKS.includes(id) ? GEDEELDE_REEKS : [id];
  return {
    ...c,
    aangepast: true,
    volgt: false,
    blokken: c.blokken.map((b) => {
      if (!samen.includes(b.id)) return b;
      const nieuw: BlokInstelling = { id: b.id };
      if (b.voorKlant !== undefined) nieuw.voorKlant = b.voorKlant;
      if (metric && kiesbareMetrics(b.id).includes(metric)) nieuw.metric = metric;
      return nieuw;
    }),
  };
}

/** De metrics die de editor bij dit blok aanbiedt: zonder omzet en ROAS bij een klant zonder omzet. */
export function metricsVoorKlant(id: BlokId, taal: Kanaaltaal): BlokMetric[] {
  return kiesbareMetrics(id).filter((m) => taal === "omzet" || !OMZET_METRICS.includes(m));
}

/**
 * De galerij: de blokken die er nog niet in staan en die bij deze klant iets kunnen tonen. Een blok
 * dat hier niet kan (een kanaal dat de klant niet heeft, Markten bij alleen Microsoft) staat er niet,
 * ook niet grijs (ontwerp sectie 3e).
 */
export function galerij(c: Concept, context: BlokContext): BlokId[] {
  const erin = new Set(c.blokken.map((b) => b.id));
  return blokkenMetData(BLOK_IDS.filter((id) => !erin.has(id)), context);
}

/** Het aantal blokken dat de klant (de viewer) ziet. */
export function zichtbaarVoorKlant(c: Concept): number {
  return c.blokken.filter(voorKlantVan).length;
}

export function naamVan(id: BlokId): string {
  return BLOK_CATALOGUS[id].naam;
}
