// Het sjabloon kiezen in de editor van een KANAALTABBLAD (akkoord eigenaar 10 december 2026).
//
// "Pagina aanpassen" op een kanaaltabblad had geen sjabloonstap. Bij een klant met één kanaal is er geen
// tabblad Alle kanalen, en dan kon de eigenaar nergens E-commerce, Leadgen of Beurs kiezen. Nu stap 1 ook
// in de kanaaleditor, met HETZELFDE sjabloon van de klant en DEZELFDE opslag als de editor van het
// Overzicht (components/dashboard/indeling-editor.tsx): een klik op een kaartje daar en Opslaan schrijft
// via slaOp(sjabloon, blokken) wat conceptAlsIndeling(kiesSjabloonVoor(s, weergave, "klant", bureau))
// door de validator geeft. Dat is hier één functie, zodat beide editors aantoonbaar hetzelfde schrijven
// (lib/indeling/__kanaal_sjabloon_test.ts). Kiezen op Google geldt dus voor de hele klant: het Overzicht
// en de woorden op elk tabblad (lib/indeling/kanaaltaal.ts).
//
// Alleen schrijven als er echt een ander sjabloon gekozen is: het huidige opnieuw "kiezen" zou een eigen
// indeling van het Overzicht (aangepaste blokken) terugzetten naar de blokken van het sjabloon, en dat is
// hier niet te zien.

import type { SjabloonId } from "@/lib/benchmark/sjabloon-voorstel";
import type { Weergave } from "./catalogus";
import type { DashboardIndeling } from "./sjablonen";
import { kiesSjabloonVoor, opslagActie } from "./editor-staat";
import { valideerIndeling, type Validatie } from "./valideer";

/** Wat de Overzicht-editor schrijft na een klik op het kaartje `sjabloon` en Opslaan (voor de klant). */
export function sjabloonOpslag(sjabloon: SjabloonId, weergave: Weergave, bureau: DashboardIndeling | null | undefined): Validatie {
  const actie = opslagActie(kiesSjabloonVoor(sjabloon, weergave, "klant", bureau));
  if (actie.soort === "niets") return { ok: false, fout: "niets te schrijven" };
  return valideerIndeling(actie.indeling);
}

/** Moet de kanaaleditor bij Opslaan het sjabloon schrijven? Alleen bij een ander sjabloon dan het huidige. */
export function moetSjabloonOpslaan(gekozen: SjabloonId | null, huidig: SjabloonId): gekozen is SjabloonId {
  return gekozen !== null && gekozen !== huidig;
}
