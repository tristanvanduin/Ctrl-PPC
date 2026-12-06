// ?indeling= in de adresbalk: een vaste indeling openen, naar het voorbeeld van ?weergave=
// (lib/weergave.ts).
//
// WAAROM. De cijfercontrole en de rookproef moeten weten wat er op het scherm staat. Met de keuze
// van de klant (uit de opslag) hangt dat af van wat iemand ooit voor de demo koos; een "Gebruiken"
// in de voorstelbalk liet de cijfercontrole dan stil een andere pagina lezen. Met
//   ?indeling=standaard              het Overzicht van altijd (de opmaak zonder raster)
//   ?indeling=sjabloon:<naam>        een sjabloon, bv. sjabloon:leadgen_b2b
//   ?indeling=blokken:<id>,<id>,...  een vaste lijst blokken, door de validator heen (de
//                                    rookproef opent zo één indeling met twaalf blokken)
// opent een script altijd hetzelfde. De parameter gaat voor zolang hij er staat en schrijft niets
// op: hij verandert de opgeslagen keuze niet, en ook de kanaaltaal niet (die volgt de klant). Een
// onbekende waarde telt als geen parameter.

import { isSjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import { PRODUCTSTANDAARD, type DashboardIndeling } from "./sjablonen";
import { valideerIndeling } from "./valideer";

export const INDELING_PARAM = "indeling";

export function indelingUitUrl(ruw: string | null | undefined): DashboardIndeling | null {
  const w = (ruw ?? "").trim();
  if (w === "standaard") return PRODUCTSTANDAARD;
  if (w.startsWith("sjabloon:")) {
    const naam = w.slice("sjabloon:".length);
    return isSjabloonId(naam) ? { sjabloon: naam, blokken: null } : null;
  }
  if (w.startsWith("blokken:")) {
    // Als eigen indeling op het sjabloon management: dat heeft geen vergrendelde blokken die de
    // validator zou eisen, en Standaard zou de pagina weer zijn eigen opmaak laten tekenen.
    const v = valideerIndeling({ sjabloon: "management", blokken: w.slice("blokken:".length).split(",").map((s) => s.trim()).filter(Boolean) });
    return v.ok ? v.indeling : null;
  }
  return null;
}
