/**
 * De telling van het blok Taken (Bevindingen): wat de badge, de kop en de lijst tonen.
 *
 * Waarom (review visueel #3, C27): de badge en "n open acties" telden alle AI-taken, ongefilterd,
 * terwijl de lijst eronder op kanaal en op het gekozen inzicht filterde. Op de tab Meta van een
 * klant met twaalf Google-taken stond dan "12" en "12 open acties" boven een lege kaart, zonder de
 * terugvalmelding en zonder de checklist (die keken ook naar de ongefilterde lijst). Nu tellen badge,
 * kop en lijst hetzelfde: de taken van DIT kanaal, en binnen een gekozen inzicht die van dat inzicht.
 *
 * Puur, zonder React.
 */

import { channelOfSopType, type InsightChannel } from "@/lib/insights/channel-of";

export interface TaakVoorTelling {
  sop_type?: string | null;
  recommendation_id?: string | null;
}

export interface TakenTelling<T> {
  /** Taken van dit kanaal (zonder kanaal: alle). Leeg = terugvalmelding en checklist. */
  kanaalTaken: T[];
  /** Wat de lijst toont: de kanaaltaken, en met een gekozen inzicht alleen die van dat inzicht. */
  zichtbaar: T[];
  /** Op Acties de AI-lijst in plaats van de checklist. */
  toontAiLijst: boolean;
  /** Het getal in de badge en in de kop "n open acties": altijd het aantal in de lijst. */
  aantal: number;
  /** Er is een inzicht gekozen en daar horen in dit kanaal geen taken bij. */
  leegBijInzicht: boolean;
}

/**
 * Een taak zonder sop_type is niet toe te wijzen (migratie 104) en valt uit elk kanaalfilter, in
 * plaats van bij Google te worden gerekend.
 */
export function takenTelling<T extends TaakVoorTelling>(opties: {
  aiTaken: readonly T[];
  kanaal?: InsightChannel | null;
  gekozenInzicht?: string | null;
  inzichtVanAanbeveling: ReadonlyMap<string, string>;
  opActies: boolean;
  openInChecklist: number;
}): TakenTelling<T> {
  const { aiTaken, kanaal, gekozenInzicht, inzichtVanAanbeveling, opActies, openInChecklist } = opties;
  const kanaalTaken = kanaal
    ? aiTaken.filter((t) => t.sop_type != null && channelOfSopType(t.sop_type) === kanaal)
    : [...aiTaken];
  const zichtbaar = gekozenInzicht
    ? kanaalTaken.filter((t) => t.recommendation_id && inzichtVanAanbeveling.get(t.recommendation_id) === gekozenInzicht)
    : kanaalTaken;
  const heeftAi = kanaalTaken.length > 0;
  return {
    kanaalTaken,
    zichtbaar,
    toontAiLijst: opActies && heeftAi,
    aantal: heeftAi ? zichtbaar.length : opActies ? openInChecklist : 0,
    leegBijInzicht: heeftAi && !!gekozenInzicht && zichtbaar.length === 0,
  };
}
