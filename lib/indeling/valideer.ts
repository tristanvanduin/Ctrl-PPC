// De kaders van een indeling (ontwerp dashboard-indelingen, sectie 6). Server, editor en later de
// AI gebruiken dezelfde validator, zodat geen van drieën iets laat opslaan wat de renderer niet
// kan tekenen.
//
// TWEE STANDEN, BEWUST:
//   valideerIndeling   voor wat er OPGESLAGEN gaat worden. Te veel blokken, een blok twee keer of
//                      een vergrendeld blok weg uit de standaard: weigeren, met de reden. Een
//                      onbekend id valt stil weg (een editor van een oudere versie, een blok dat
//                      net vervallen is) en staat in `weggelaten`, zodat de editor het kan zeggen.
//   leesIndeling       voor wat er al STAAT. Nooit een fout: het dashboard crasht niet op een rij
//                      die er ooit in kwam. Onbekend weg, dubbel weg, na twaalf afgekapt; een
//                      onbekend sjabloon is "niets opgeslagen".

import { z } from "zod";
import { SJABLOON_IDS, isSjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, MAX_BLOKKEN, isBlokId, type BlokId } from "./catalogus";
import { STANDAARD_PER_WEERGAVE, type DashboardIndeling } from "./sjablonen";

const IndelingInvoer = z.object({
  sjabloon: z.enum(SJABLOON_IDS),
  blokken: z.array(z.string()).nullable().optional(),
});

export type Validatie =
  | { ok: true; indeling: DashboardIndeling; weggelaten: string[] }
  | { ok: false; fout: string };

/**
 * De vergrendelde blokken die in BEIDE standaardweergaven staan. Een opgeslagen indeling geldt voor
 * beide weergaven, dus alleen wat in beide de standaard is, kan in beide verplicht zijn. Vandaag is
 * dat Kanaaltotalen; Doel staat alleen in de vertrouwde standaard (de jaarkaarten) en draagt op het
 * Overzicht geen merkteken.
 */
export const VERGRENDELD_IN_STANDAARD: readonly BlokId[] = STANDAARD_PER_WEERGAVE.oud
  .filter((id) => STANDAARD_PER_WEERGAVE.nieuw.includes(id) && BLOK_CATALOGUS[id].vergrendeld);

export function valideerIndeling(ruw: unknown): Validatie {
  const p = IndelingInvoer.safeParse(ruw);
  if (!p.success) return { ok: false, fout: `ongeldige indeling: ${p.error.issues.map((i) => `${i.path.join(".") || "invoer"}: ${i.message}`).join("; ")}` };
  const { sjabloon } = p.data;
  if (p.data.blokken == null) return { ok: true, indeling: { sjabloon, blokken: null }, weggelaten: [] };

  const weggelaten = p.data.blokken.filter((id) => !isBlokId(id));
  const blokken = p.data.blokken.filter(isBlokId);
  const dubbel = blokken.find((id, i) => blokken.indexOf(id) !== i);
  if (dubbel) return { ok: false, fout: `het blok ${BLOK_CATALOGUS[dubbel].naam} staat er twee keer in` };
  if (blokken.length > MAX_BLOKKEN) return { ok: false, fout: `hooguit ${MAX_BLOKKEN} blokken, dit zijn er ${blokken.length}` };
  if (blokken.length === 0) return { ok: false, fout: "een indeling zonder blokken" };
  if (sjabloon === "standaard") {
    const weg = VERGRENDELD_IN_STANDAARD.filter((id) => !blokken.includes(id));
    if (weg.length > 0) {
      return { ok: false, fout: `${weg.map((id) => BLOK_CATALOGUS[id].naam).join(", ")} kan niet uit de standaard: de cijfercontrole leest daar zijn merktekens` };
    }
  }
  return { ok: true, indeling: { sjabloon, blokken }, weggelaten };
}

/** Een opgeslagen indeling lezen, zonder ooit te falen; null als er geen bruikbaar sjabloon staat. */
export function leesIndeling(sjabloon: unknown, blokken: unknown): DashboardIndeling | null {
  if (!isSjabloonId(sjabloon)) return null;
  if (!Array.isArray(blokken)) return { sjabloon, blokken: null };
  const schoon = [...new Set(blokken.filter(isBlokId))].slice(0, MAX_BLOKKEN);
  return { sjabloon, blokken: schoon.length > 0 ? schoon : null };
}
