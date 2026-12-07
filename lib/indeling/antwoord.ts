// De vorm van het antwoord over de indeling van één klant: wat de server uitlevert
// (lib/indeling/indeling-server.ts) en wat de browser leest (lib/indeling/use-indeling.ts). Apart en
// zonder imports met serverwerk, zodat de browser de vorm kan delen zonder de servercode mee te nemen.

import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import type { OpgeslagenKeuze } from "./keuze-opslag";
import type { KanaalBlokInstelling } from "./kanaal-indeling";

/**
 * De indelingen van de kanaaltabbladen (fase 7). Per kanaal alleen als er iets staat. Voor een viewer:
 * `keuze` is de GELDENDE lijst (klant, anders bureau) zonder de blokken "niet voor klant" (mag leeg
 * zijn: een leeg raster), en `bureaustandaard` is leeg, zoals filterVoorKijker op het Overzicht.
 */
export interface KanaalIndelingenAntwoord {
  keuze: Partial<Record<Kanaal, KanaalBlokInstelling[]>>;
  bureaustandaard: Partial<Record<Kanaal, KanaalBlokInstelling[]>>;
}

export interface IndelingRechten {
  /** Een sjabloon kiezen (settings:write en de bureaugrens). */
  schrijven: boolean;
  /** Een eigen indeling: de editor (ook Growth+). */
  eigen: boolean;
  /** De bureaustandaard opslaan (ook indeling:bureau, alleen admin). */
  bureau: boolean;
}

export const GEEN_RECHTEN: IndelingRechten = { schrijven: false, eigen: false, bureau: false };

export interface IndelingAntwoord {
  keuze: OpgeslagenKeuze | null;
  bureaustandaard: OpgeslagenKeuze | null;
  kijker: boolean;
  rechten: IndelingRechten;
  /** false: lokaal zonder service-rol, er is niets op te slaan. */
  opslag: boolean;
  /**
   * De kanaaltabbladen (fase 7). null = niet te lezen (dan de productstandaard, en geen kanaal-editor);
   * ontbreekt = niet gevraagd of niet op tijd (dan vraagt de browser het antwoord zelf). Het klantrapport
   * en elke aanroep zonder `metKanalen` krijgen dit veld niet.
   */
  kanalen?: KanaalIndelingenAntwoord | null;
}
