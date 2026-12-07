"use client";

// De campagnerijen voor de gekozen periode (en de vergelijkingsperiode), per kanaal, één keer per
// stuk geladen. Het rekenwerk staat in campagne-periode.ts.
//
// GEEN VERZOEK PER WISSEL ALS DE RIJEN AL BINNEN ZIJN. Per klant en kanaal wordt onthouden welke
// dagen er geladen zijn. Een periode (met zijn vergelijking) die daarbinnen valt, rekent op wat er
// al is: van 12 naar 3 maanden, of de vergelijking uit, kost niets. Pas een periode die ergens
// buiten valt, laadt opnieuw, en dan meteen de omhullende van oud en nieuw, zodat terugschakelen
// weer niets kost.
//
// Het laden zelf (pagina voor pagina, de conversieselectie) staat in campagne-lading.ts, zonder
// "use client", zodat ook de server (de chatcontext) dezelfde rijen op dezelfde manier leest.

import { useEffect, useMemo, useState } from "react";
import { dbSelect } from "@/lib/data-access/client-read";
import { loadClientSettingsRij } from "@/lib/client-settings";
import { resolveChannelConversionConfig, type ChannelConversionConfig } from "@/lib/analysis/channel-conversion-config";
import type { Dag, DagPeriode } from "@/lib/period/dag-periode";
import type { CampagneKanaal, CampagneRij } from "./campagne-periode";
import { campagneRijenUit, laadKanaal as laadKanaalMet, type KanaalLading, type Lees } from "./campagne-lading";

export {
  CAMPAGNE_DAGTABEL, campagneDagkolommen, allePaginas, campagneRijenUit,
  type Lees, type KanaalLading,
} from "./campagne-lading";

/** Laadt één kanaal over `span` (campagne-lading.ts); in de browser standaard met dbSelect. */
export function laadKanaal(clientId: string, kanaal: CampagneKanaal, span: DagPeriode, lees: Lees = dbSelect as Lees): Promise<KanaalLading> {
  return laadKanaalMet(clientId, kanaal, span, lees);
}

/** Dekt `span` de periode `nodig`? */
export function dekt(span: DagPeriode, nodig: DagPeriode): boolean {
  return span.start <= nodig.start && span.eind >= nodig.eind;
}

/** De omhullende van twee periodes. */
export function omhullende(a: DagPeriode, b: DagPeriode | null): DagPeriode {
  if (!b) return a;
  return { start: a.start < b.start ? a.start : b.start, eind: a.eind > b.eind ? a.eind : b.eind };
}

// Per klant en kanaal: wat er geladen is (of wordt). Een mislukte lading wordt vergeten, zodat een
// volgende keuze het opnieuw probeert.
const cache = new Map<string, { span: DagPeriode; belofte: Promise<KanaalLading> }>();

/** Het kanaal over `nodig`: uit wat er al is als dat het dekt, anders een nieuwe lading. */
export function laadMetCache(clientId: string, kanaal: CampagneKanaal, nodig: DagPeriode, lees: Lees = dbSelect as Lees): Promise<KanaalLading> {
  const sleutel = `${clientId}|${kanaal}`;
  const er = cache.get(sleutel);
  if (er && dekt(er.span, nodig)) return er.belofte;
  const span = er ? omhullende(er.span, nodig) : nodig;
  const belofte = laadKanaal(clientId, kanaal, span, lees);
  cache.set(sleutel, { span, belofte });
  belofte.catch(() => { if (cache.get(sleutel)?.belofte === belofte) cache.delete(sleutel); });
  return belofte;
}

/** Alleen voor de tests: begin met een lege cache. */
export function vergeetCampagneCache(): void {
  cache.clear();
}

export interface CampagnePeriodeStaat {
  /** Per kanaal de rijen (met de selectie van de klant), of null zolang er niets is. */
  rijen: Partial<Record<CampagneKanaal, { dagen: CampagneRij[]; maanden: CampagneRij[]; eersteDag: Dag | null; bronStart: Dag | null }>> | null;
  /** Per kanaal dat niet te laden was, waarom. */
  fouten: string[];
  /** De conversieselectie van de klant, waarmee de rijen geteld zijn; null zolang er niets is. */
  convConfig: ChannelConversionConfig | null;
  laden: boolean;
}

/**
 * De campagnerijen van `kanalen` over de periode en de vergelijkingsperiode. Uit (`actief` false):
 * geen enkel verzoek. `laden` is waar zolang wat er geladen is de gevraagde dagen niet dekt; dan
 * tonen de tabellen een laadvlak en niet de vorige rijen, want een totaalrij over rijen die de nieuwe
 * periode maar half dekken, is een verkeerd getal met een merkteken erop. Een wissel binnen wat er al
 * is (de cache dekt hem), laadt niet en toont dus ook geen laadvlak.
 */
export function useCampagnePeriode({ clientId, kanalen, periode, vergelijking, actief }: {
  clientId: string;
  kanalen: readonly CampagneKanaal[];
  periode: DagPeriode;
  vergelijking: DagPeriode | null;
  actief: boolean;
}): CampagnePeriodeStaat {
  const span = omhullende(periode, vergelijking);
  const kanalenSleutel = kanalen.join(",");
  const [geladen, setGeladen] = useState<{ clientId: string; ladingen: KanaalLading[]; fouten: string[]; convConfig: ChannelConversionConfig; span: DagPeriode } | null>(null);

  useEffect(() => {
    if (!actief) return;
    let weg = false;
    const welke = kanalenSleutel ? (kanalenSleutel.split(",") as CampagneKanaal[]) : [];
    Promise.all([
      Promise.all(welke.map((k) => laadMetCache(clientId, k, { start: span.start, eind: span.eind }).then(
        (l) => ({ l, fout: null as string | null }),
        (e: unknown) => ({ l: null, fout: `${k}: ${e instanceof Error ? e.message : String(e)}` }),
      ))),
      loadClientSettingsRij(clientId),
    ]).then(([uit, settings]) => {
      if (weg) return;
      setGeladen({
        clientId,
        ladingen: uit.flatMap((u) => (u.l ? [u.l] : [])),
        fouten: uit.flatMap((u) => (u.fout ? [u.fout] : [])),
        convConfig: resolveChannelConversionConfig((settings.data?.channel_conversion_config ?? null) as Partial<ChannelConversionConfig> | null),
        // Wat de ladingen samen dekken (de cache kan meer hebben dan er nu gevraagd werd): een
        // terugwissel binnen dat stuk toont geen laadvlak.
        span: uit.reduce<DagPeriode>((d, u) => (u.l ? { start: u.l.span.start > d.start ? u.l.span.start : d.start, eind: u.l.span.eind < d.eind ? u.l.span.eind : d.eind } : d),
          { start: "0000-01-01", eind: "9999-12-31" }),
      });
    });
    return () => { weg = true; };
  }, [actief, clientId, kanalenSleutel, span.start, span.eind]);

  const huidig = geladen && geladen.clientId === clientId ? geladen : null;
  const rijen = useMemo(() => {
    if (!huidig) return null;
    const uit: NonNullable<CampagnePeriodeStaat["rijen"]> = {};
    for (const l of huidig.ladingen) uit[l.kanaal] = { ...campagneRijenUit(l, huidig.convConfig), eersteDag: l.eersteDag, bronStart: l.bronStart };
    return uit;
  }, [huidig]);
  return {
    rijen,
    fouten: huidig?.fouten ?? [],
    convConfig: huidig?.convConfig ?? null,
    laden: actief && (!huidig || !dekt(huidig.span, span)),
  };
}
