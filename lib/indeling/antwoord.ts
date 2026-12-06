// De vorm van het antwoord over de indeling van één klant: wat de server uitlevert
// (lib/indeling/indeling-server.ts) en wat de browser leest (lib/indeling/use-indeling.ts). Apart en
// zonder imports met serverwerk, zodat de browser de vorm kan delen zonder de servercode mee te nemen.

import type { OpgeslagenKeuze } from "./keuze-opslag";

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
}
