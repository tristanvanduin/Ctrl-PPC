// "Niet voor klant" (fase 4): wat de rol viewer ("Meekijker") van een indeling krijgt.
//
// OP DE SERVER, NIET MET CSS. Het blok gaat niet mee in het antwoord dat de viewer krijgt (de
// GET-route en de server-gelezen beginwaarde, lib/indeling/indeling-server.ts). Een blok dat alleen
// verborgen wordt, staat nog in de DOM en in het antwoord; een klant die de broncode opent, leest dan
// het logboek en de to-do's van het bureau.
//
// WEERGAVE, GEEN DATAGRENS. Dit bepaalt welke blokken de pagina van een viewer TEKENT, en dus welke
// data hij ophaalt. De routes achter die blokken (/api/overzicht/logboek en de bronnen van Wat nu)
// eisen client:read, en dat heeft de viewer: wie ze zelf aanroept, krijgt de data. Dat was voor fase 4
// al zo (de vaste standaardopmaak toonde de viewer het logboek gewoon). Moet "niet voor klant" ook een
// datagrens worden, dan horen die routes de viewer te weigeren; dat is een beslissing over de rol, niet
// over de indeling, en hij is hier niet genomen.
//
// EEN SJABLOON WORDT UITGESCHREVEN. Zonder eigen blokken volgt een indeling de lijst van zijn
// sjabloon, en daarin staan blokken die standaard niet voor de klant zijn (Wat nu, Weglekken,
// Gezondheid, Logboek; de catalogus). Voor de viewer wordt die lijst dan een eigen lijst zonder die
// blokken. Voor Standaard is dat de lijst van BEIDE weergaven samen (de viewer kan de weergave zelf
// omzetten), zonder de verborgen blokken; dat zijn er tien, onder het maximum. De viewer ziet dan het
// raster en niet de vaste standaardopmaak: die opmaak kan geen blok weglaten zonder zijn uitgemeten
// verhoudingen te verliezen, en het logboek en Wat nu staan er vast in.
//
// Blijft er niets over (een indeling met alleen interne blokken), dan alleen de kerncijfers: een
// lege lijst leest overal als "het sjabloon volgen", en dan kwam alles weer terug.

import { SJABLOON_BLOKKEN, STANDAARD_PER_WEERGAVE, voorKlantVan, type BlokInstelling, type DashboardIndeling } from "./sjablonen";
import type { BlokId } from "./catalogus";

const STANDAARD_BEIDE: readonly BlokId[] = [...new Set([...STANDAARD_PER_WEERGAVE.nieuw, ...STANDAARD_PER_WEERGAVE.oud])];

/** De indeling zoals de viewer hem krijgt. Ongewijzigd als er niets voor hem verborgen is. */
export function voorKijker(i: DashboardIndeling): DashboardIndeling {
  const lijst: readonly BlokInstelling[] = i.blokken
    ?? (i.sjabloon === "standaard" ? STANDAARD_BEIDE : SJABLOON_BLOKKEN[i.sjabloon]).map((id) => ({ id }));
  const zichtbaar = lijst.filter(voorKlantVan);
  if (i.blokken === null && zichtbaar.length === lijst.length) return i;
  return { sjabloon: i.sjabloon, blokken: zichtbaar.length > 0 ? zichtbaar : [{ id: "kerncijfers" }] };
}

/** Hetzelfde voor een indeling die er misschien niet is. */
export function voorKijkerOfNiets(i: DashboardIndeling | null): DashboardIndeling | null {
  return i ? voorKijker(i) : null;
}
