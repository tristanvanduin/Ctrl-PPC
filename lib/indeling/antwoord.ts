// De vorm van het antwoord over de indeling van één klant: wat de server uitlevert
// (lib/indeling/indeling-server.ts) en wat de browser leest (lib/indeling/use-indeling.ts). Apart en
// zonder imports met serverwerk, zodat de browser de vorm kan delen zonder de servercode mee te nemen.

import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import type { OpgeslagenKeuze } from "./keuze-opslag";
import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { BlokInstelling } from "./sjablonen";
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
  /** Het AI-voorstel (fase 8): INDELING_AI aan, demo-klant, en eigen. Alleen aanwezig als het waar is. */
  ai?: true;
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

/**
 * Het antwoord van POST /api/indeling/voorstel (fase 8, lib/indeling/ai-voorstel.ts). Hier en niet daar:
 * de editor leest de vorm, en dat bestand trekt de router mee.
 *
 *   voorstel       een sjabloon (en eventueel eigen blokken) om als concept te tonen; nooit opgeslagen.
 *                  bron "beslismodel": het beslisniveau koos met zekerheid >= 0,8; bron "regels": het
 *                  beslisniveau gaf niets bruikbaars, dit zijn de regels van stelSjabloonVoor.
 *   geen_voorstel  het beslisniveau was niet zeker genoeg: geen voorstel, ook niet uit de regels.
 *
 * `kansen`: per label uit de vaste set de kans die het beslismodel gaf (leeg als het er geen gaf, of
 * bij de regels). `resterend`: hoeveel voorstellen het bureau vandaag nog heeft.
 */
export type AiVoorstelAntwoord =
  | {
      soort: "voorstel";
      bron: "beslismodel" | "regels";
      sjabloon: SjabloonId;
      blokken: BlokInstelling[] | null;
      zekerheid: number | null;
      kansen: Record<string, number>;
      reden: string;
      blokkenStap: "uit" | "toegepast" | "gelijk" | "weggevallen";
      weggelaten: string[];
      resterend: number;
    }
  | { soort: "geen_voorstel"; label: SjabloonId; zekerheid: number; kansen: Record<string, number>; reden: string; resterend: number };
