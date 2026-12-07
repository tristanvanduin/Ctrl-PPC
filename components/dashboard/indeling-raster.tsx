"use client";

// De renderer van een dashboardindeling (ontwerp dashboard-indelingen, sectie 6 en 7; fase 3).
//
// Twee standen:
//   - `blokken` null: de STANDAARD. Dan tekent de pagina zijn eigen opmaak (`standaard`), precies
//     zoals hij was: dezelfde DOM, dezelfde merktekens, dezelfde volgorde, niets eromheen. Een
//     raster eromheen zou de afstanden en de breedtes van een uitgemeten pagina veranderen (de
//     wereldkaart naast Account Health is op hoogte afgesteld), en de cijfercontrole en de
//     kaartoverloop moeten op Standaard niets merken.
//   - anders het RASTER: vier kolommen vanaf lg, daaronder één; S, M en L zijn 1, 2 en 4 kolommen.
//
// Elk blok in het raster:
//   - in een <div> met automatische hoogte, op een raster met `items-start`. Rastercellen rekken
//     anders naar de hoogste van hun rij, en een kind met h-full (Kerncijfer) duwt dan alles na
//     zich buiten de kaart (AGENTS.md, de kaartoverloop). De div draagt data-blok, zodat een
//     browsercontrole weet welk blok waar staat;
//   - in een eigen OnderdeelGrens: een kapot blok laat de rest staan en zegt welk blok het was;
//   - alleen als het iets te tonen heeft (BLOK_CATALOGUS[id].heeftData op wat de pagina al weet).
//     Wat niets heeft, valt weg en het raster sluit aan: geen leeg kader, geen "nog geen data".
//
// De blokken halen hier niets op: `teken` krijgt de JSX van de pagina, die leest uit de providers
// en hooks die er al zijn. Een blok zonder tekening in `teken` valt ook weg (en tsc eist er een
// voor elk rasterblok, zie RasterBlokId).

import type { ReactNode } from "react";
import { OnderdeelGrens } from "@/app/(app)/foutgrens";
import { BLOK_CATALOGUS, blokkenMetData, type BlokContext, type BlokId, type Maat } from "@/lib/indeling/catalogus";
import { kanaalBlokkenMetData, kanaalDefinitie, type KanaalBlokContext, type KanaalBlokId } from "@/lib/indeling/kanaal-catalogus";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";

const KOLOMMEN: Record<Maat, string> = {
  S: "lg:col-span-1",
  M: "lg:col-span-2",
  L: "lg:col-span-4",
};

/** Een tekening per blok. Een functie en geen waarde: alleen wat in de indeling staat, wordt gemaakt. */
export type BlokTekening = () => ReactNode;

export function IndelingRaster({ blokken, context, teken, standaard }: {
  /** De rasterblokken in volgorde; null = de standaardopmaak van de pagina. */
  blokken: readonly BlokId[] | null;
  context: BlokContext;
  teken: Partial<Record<BlokId, BlokTekening>>;
  standaard: () => ReactNode;
}) {
  if (blokken === null) return <>{standaard()}</>;
  const zichtbaar = blokkenMetData(blokken, context).filter((id) => teken[id]);
  return (
    <RasterCellen alle={blokken} zichtbaar={zichtbaar} maat={(id) => BLOK_CATALOGUS[id].maat} naam={(id) => BLOK_CATALOGUS[id].naam} teken={teken} />
  );
}

/**
 * De cellen van een raster, gedeeld door het Overzicht (IndelingRaster) en de kanaaltabbladen
 * (KanaalIndelingRaster, fase 7): dezelfde classes, dezelfde grens per blok. `alle` is de hele indeling
 * (data-indeling, ook wat hier niets toont), `zichtbaar` de cellen die getekend worden. Niets zichtbaar:
 * niets, geen leeg raster.
 */
export function RasterCellen<Id extends string>({ alle, zichtbaar, maat, naam, teken, kenmerken }: {
  alle: readonly Id[];
  zichtbaar: readonly Id[];
  maat: (id: Id) => Maat;
  naam: (id: Id) => string;
  teken: Partial<Record<Id, BlokTekening>>;
  /** Extra data-* op het raster (data-kanaal). */
  kenmerken?: Record<`data-${string}`, string>;
}) {
  if (zichtbaar.length === 0) return null;
  return (
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-4" data-indeling={alle.join(",")} {...kenmerken}>
      {zichtbaar.map((id) => (
        <div key={id} className={`min-w-0 ${KOLOMMEN[maat(id)]}`} data-blok={id}>
          <OnderdeelGrens onderdeel={naam(id)}>{teken[id]!()}</OnderdeelGrens>
        </div>
      ))}
    </div>
  );
}

/**
 * Het raster van een eigen KANAALindeling (fase 7): de blokken met data en een tekening, in de volgorde
 * van de indeling, in dezelfde cellen als het Overzicht. De tekeningen staan in kanaal-raster.tsx.
 */
export function KanaalIndelingRaster({ kanaal, ids, context, teken }: {
  kanaal: Kanaal;
  ids: readonly KanaalBlokId[];
  context: KanaalBlokContext;
  teken: Partial<Record<KanaalBlokId, BlokTekening>>;
}) {
  const zichtbaar = kanaalBlokkenMetData(kanaal, ids, context).filter((id) => teken[id]);
  return (
    <RasterCellen alle={ids} zichtbaar={zichtbaar} maat={(id) => kanaalDefinitie(kanaal, id).maat} naam={(id) => kanaalDefinitie(kanaal, id).naam}
      teken={teken} kenmerken={{ "data-kanaal": kanaal }} />
  );
}
