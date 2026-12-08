// De rekenregels van de editor op een kanaaltabblad (dashboard-indelingen fase 7), zonder React: wat er
// in de lijst staat, wat in de galerij, wat er weg mag en wat Opslaan doet. De tegenhanger van
// lib/indeling/editor-staat.ts, zonder sjabloon en zonder metric (een kanaal kent geen van beide). De
// component (components/dashboard/kanaal-indeling-editor.tsx) tekent alleen.

import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import type { Weergave } from "./catalogus";
import {
  KANAAL_STANDAARD, MAX_BLOKKEN, VERGRENDELD_IN_KANAALSTANDAARD, isKanaalBlokId, kanaalBlokken, kanaalBlokkenMetData,
  type KanaalBlokContext, type KanaalBlokId,
} from "./kanaal-catalogus";
import { voorKlantVanKanaal, type KanaalBlokInstelling } from "./kanaal-indeling";

export interface KanaalConcept {
  kanaal: Kanaal;
  blokken: KanaalBlokInstelling[];
  /**
   * De klant volgt (de bureaustandaard of de productstandaard) en er is nog niets veranderd. Dan schrijft
   * Opslaan NIETS: met de blokken van het bureau als eigen lijst volgde hij het bureau niet meer. Elke
   * wijziging zet dit uit.
   */
  volgt: boolean;
}

/** Het concept waarmee de editor opent: wat er nu geldt, of (null) de standaard van deze weergave. */
export function beginKanaalConcept(k: Kanaal, geldt: readonly KanaalBlokInstelling[] | null, w: Weergave, volgt: boolean): KanaalConcept {
  const blokken = geldt ? geldt.filter((b) => isKanaalBlokId(k, b.id)).map((b) => ({ ...b })) : KANAAL_STANDAARD[k][w].map((id) => ({ id }));
  return { kanaal: k, blokken, volgt };
}

/** Mag dit blok niet weg (en niet verborgen)? De merktekens van de cijfercontrole; vandaag geen. */
export function isVastKanaal(k: Kanaal, id: KanaalBlokId): boolean {
  return VERGRENDELD_IN_KANAALSTANDAARD[k].includes(id);
}

export function verplaatsKanaal(c: KanaalConcept, van: number, naar: number): KanaalConcept {
  if (van === naar || van < 0 || naar < 0 || van >= c.blokken.length || naar >= c.blokken.length) return c;
  const lijst = [...c.blokken];
  const [b] = lijst.splice(van, 1);
  lijst.splice(naar, 0, b);
  return { ...c, blokken: lijst, volgt: false };
}

export function haalWegKanaal(c: KanaalConcept, id: KanaalBlokId): KanaalConcept {
  if (isVastKanaal(c.kanaal, id) || !c.blokken.some((b) => b.id === id)) return c;
  return { ...c, blokken: c.blokken.filter((b) => b.id !== id), volgt: false };
}

/** Een blok uit de galerij erbij. Al erin, vol, of niet van dit kanaal: niets. */
export function voegToeKanaal(c: KanaalConcept, id: KanaalBlokId): KanaalConcept {
  if (!isKanaalBlokId(c.kanaal, id) || c.blokken.some((b) => b.id === id) || c.blokken.length >= MAX_BLOKKEN) return c;
  return { ...c, blokken: [...c.blokken, { id }], volgt: false };
}

/** Het oog: zichtbaar voor de klant of niet. Een vast blok blijft zichtbaar. */
export function zetVoorKlantKanaal(c: KanaalConcept, id: KanaalBlokId, voorKlant: boolean): KanaalConcept {
  if ((isVastKanaal(c.kanaal, id) && !voorKlant) || !c.blokken.some((b) => b.id === id)) return c;
  return { ...c, blokken: c.blokken.map((b) => (b.id === id ? { ...b, voorKlant } : b)), volgt: false };
}

/** De galerij: de blokken van dit kanaal die er nog niet in staan en die hier iets kunnen tonen. */
export function kanaalGalerij(c: KanaalConcept, ctx: KanaalBlokContext): KanaalBlokId[] {
  const erin = new Set(c.blokken.map((b) => b.id));
  return kanaalBlokkenMetData(c.kanaal, kanaalBlokken(c.kanaal).filter((id) => !erin.has(id)), ctx);
}

/** Wat Opslaan doet: niets (een volger die niets veranderde) of deze lijst als keuze voor dit kanaal. */
export function kanaalOpslagActie(c: KanaalConcept): { soort: "niets" } | { soort: "keuze"; blokken: KanaalBlokInstelling[] } {
  return c.volgt ? { soort: "niets" } : { soort: "keuze", blokken: c.blokken.map((b) => ({ ...b })) };
}

/** Het aantal blokken dat de klant (de viewer) ziet. */
export function zichtbaarVoorKlantKanaal(c: KanaalConcept): number {
  return c.blokken.filter((b) => voorKlantVanKanaal(c.kanaal, b)).length;
}
