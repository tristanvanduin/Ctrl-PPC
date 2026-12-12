// Wat het accountscherm zegt over de automatische eerste synchronisatie (lib/sync/eerste-sync.ts).
// Zonder serverimports, zodat de pagina hem kan laden.

import { DAGSYNC_MOMENT, MAX_EEN_NACHT } from "@/lib/tenancy/google-accountkeuze-tekst";
import type { NachtReden } from "./eerste-sync";

/** De vorm die POST /api/connections/google-ads/accounts teruggeeft als `eersteSync`. */
export interface EersteSyncAntwoord { nu: string[]; nacht: string[]; redenen: NachtReden[] }

const REDENEN: readonly NachtReden[] = ["per_keer", "dagplafond", "actief", "koppeling", "planning"];

/** Leest `eersteSync` uit een antwoord; iets anders (een oudere server) geeft leeg. */
export function leesEersteSync(v: unknown): EersteSyncAntwoord {
  const o = (v && typeof v === "object" ? v : {}) as { nu?: unknown; nacht?: unknown; redenen?: unknown };
  const lijst = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
  return {
    nu: lijst(o.nu),
    nacht: lijst(o.nacht),
    redenen: lijst(o.redenen).filter((r): r is NachtReden => (REDENEN as readonly string[]).includes(r)),
  };
}

/** Waarom er klanten naar de nacht gaan, in gewone taal. */
const REDEN_TEKST: Record<NachtReden, string> = {
  per_keer: "er starten er hoogstens drie per keer",
  dagplafond: "Google staat per dag maar een beperkt aantal opvragingen toe en het deel voor eerste en handmatige synchronisaties is op tot de dagelijkse reset rond 09:00 Nederlandse tijd (ook handmatige synchronisaties tellen mee)",
  actief: "er lopen al andere eerste synchronisaties",
  koppeling: "de Google-koppeling van je bureau werkt nu niet; koppel opnieuw, anders lukt ook de dagelijkse synchronisatie niet",
  planning: "de achtergrondsynchronisatie kon nu niet worden ingepland",
};

/** De melding; null als er niets automatisch gestart of uitgesteld is. */
export function eersteSyncTekst(nu: number, nacht: number, redenen: readonly NachtReden[] = []): string | null {
  if (nu <= 0 && nacht <= 0) return null;
  const delen: string[] = [];
  if (nu > 0) {
    // Verleden tijd: de melding blijft de hele paginasessie staan (ook naast een latere melding), en leest de
    // stand van de syncs niet. "Loopt nu" klopte dan niet meer zodra ze klaar of mislukt waren.
    delen.push(`De eerste synchronisatie is op de achtergrond gestart voor ${nu === 1 ? "1 klant" : `${nu} klanten`}, een paar minuten per klant. Je hoeft niets te doen; de cijfers verschijnen vanzelf.`);
  }
  if (nacht > 0) {
    const wie = nu > 0
      ? (nacht === 1 ? "1 andere klant volgt" : `${nacht} andere klanten volgen`)
      : (nacht === 1 ? "De nieuwe klant volgt" : `De ${nacht} nieuwe klanten volgen`);
    // Dezelfde grens als syncBelofte: boven MAX_EEN_NACHT belooft de tekst geen enkele nacht.
    const wanneer = nacht <= MAX_EEN_NACHT
      ? `in de volgende dagelijkse synchronisatie (${DAGSYNC_MOMENT})`
      : `in de dagelijkse synchronisaties van de komende dagen (${DAGSYNC_MOMENT})`;
    const waarom = redenen.map((r) => REDEN_TEKST[r]).filter(Boolean);
    delen.push(`${wie} ${wanneer}${waarom.length > 0 ? `: ${waarom.join("; ")}` : ""}.`);
  }
  return delen.join(" ");
}
