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
//
// TWEE VORMEN VAN EEN BLOK (fase 4). Nu een object { id, voorKlant?, metric? }; tot fase 3 alleen het
// id als tekst. Beide worden gelezen en geaccepteerd, en de uitkomst is altijd de objectvorm: zo
// hoeft niemand de rijen van fase 3 om te zetten (migratie 119 staat elke jsonb-lijst toe). Een object
// met een ander veld (een kleur, een grafiektype, een titel) weigert de validator: dat zijn de kaders
// van sectie 6, en stil weglaten zou de editor laten denken dat het opgeslagen is.

import { z } from "zod";
import { SJABLOON_IDS, isSjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { BLOK_CATALOGUS, GEDEELDE_REEKS, MAX_BLOKKEN, isBlokId, isBlokMetric, kiesbareMetrics, type BlokId } from "./catalogus";
import { STANDAARD_PER_WEERGAVE, voorKlantVan, type BlokInstelling, type DashboardIndeling } from "./sjablonen";

const BlokInvoer = z.union([
  z.string(),
  z.object({ id: z.string(), voorKlant: z.boolean().optional(), metric: z.string().optional() }).strict(),
]);

const IndelingInvoer = z.object({
  sjabloon: z.enum(SJABLOON_IDS),
  blokken: z.array(BlokInvoer).nullable().optional(),
});

/** Het id van een blok in een van beide vormen, of null als het er geen heeft. */
export function blokIdVan(ruw: unknown): string | null {
  if (typeof ruw === "string") return ruw;
  if (ruw && typeof ruw === "object" && typeof (ruw as { id?: unknown }).id === "string") return (ruw as { id: string }).id;
  return null;
}

/** Een blok in de objectvorm, alleen met de velden die er echt staan (geen `undefined` in de jsonb). */
function alsInstelling(id: BlokId, voorKlant: unknown, metric: unknown): BlokInstelling {
  const b: BlokInstelling = { id };
  if (typeof voorKlant === "boolean") b.voorKlant = voorKlant;
  if (isBlokMetric(metric) && kiesbareMetrics(id).includes(metric)) b.metric = metric;
  return b;
}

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

  const weggelaten: string[] = [];
  const blokken: BlokInstelling[] = [];
  for (const b of p.data.blokken) {
    const id = typeof b === "string" ? b : b.id;
    if (!isBlokId(id)) { weggelaten.push(id); continue; }
    if (blokken.some((x) => x.id === id)) return { ok: false, fout: `het blok ${BLOK_CATALOGUS[id].naam} staat er twee keer in` };
    if (typeof b !== "string" && b.metric !== undefined && !(isBlokMetric(b.metric) && kiesbareMetrics(id).includes(b.metric))) {
      const mag = kiesbareMetrics(id);
      return { ok: false, fout: mag.length === 0 ? `${BLOK_CATALOGUS[id].naam} heeft geen keuze voor de metric` : `${BLOK_CATALOGUS[id].naam} kent de metric ${b.metric} niet (wel: ${mag.join(", ")})` };
    }
    blokken.push(typeof b === "string" ? { id } : alsInstelling(id, b.voorKlant, b.metric));
  }
  if (blokken.length > MAX_BLOKKEN) return { ok: false, fout: `hooguit ${MAX_BLOKKEN} blokken, dit zijn er ${blokken.length}` };
  if (blokken.length === 0) return { ok: false, fout: "een indeling zonder blokken" };
  const gedeeld = [...new Set(blokken.filter((b) => GEDEELDE_REEKS.includes(b.id) && b.metric).map((b) => b.metric))];
  if (gedeeld.length > 1) {
    return { ok: false, fout: `${GEDEELDE_REEKS.map((id) => BLOK_CATALOGUS[id].naam).join(" en ")} tekenen dezelfde reeks en kunnen geen verschillende metric hebben` };
  }
  if (sjabloon === "standaard") {
    const weg = VERGRENDELD_IN_STANDAARD.filter((id) => !blokken.some((b) => b.id === id));
    if (weg.length > 0) {
      return { ok: false, fout: `${weg.map((id) => BLOK_CATALOGUS[id].naam).join(", ")} kan niet uit de standaard: de cijfercontrole leest daar zijn merktekens` };
    }
    // Verbergen voor de klant is voor de klant hetzelfde als weghalen; dezelfde grens.
    const verborgen = blokken.find((b) => VERGRENDELD_IN_STANDAARD.includes(b.id) && !voorKlantVan(b));
    if (verborgen) return { ok: false, fout: `${BLOK_CATALOGUS[verborgen.id].naam} kan in de standaard niet voor de klant verborgen worden` };
  }
  return { ok: true, indeling: { sjabloon, blokken }, weggelaten };
}

/** Een opgeslagen indeling lezen, zonder ooit te falen; null als er geen bruikbaar sjabloon staat. */
export function leesIndeling(sjabloon: unknown, blokken: unknown): DashboardIndeling | null {
  if (!isSjabloonId(sjabloon)) return null;
  if (!Array.isArray(blokken)) return { sjabloon, blokken: null };
  const schoon: BlokInstelling[] = [];
  for (const b of blokken) {
    const id = blokIdVan(b);
    if (!isBlokId(id) || schoon.some((x) => x.id === id)) continue;
    const o = typeof b === "object" && b ? (b as { voorKlant?: unknown; metric?: unknown }) : {};
    schoon.push(alsInstelling(id, o.voorKlant, o.metric));
    if (schoon.length === MAX_BLOKKEN) break;
  }
  return { sjabloon, blokken: schoon.length > 0 ? schoon : null };
}
