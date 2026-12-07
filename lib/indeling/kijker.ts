// "Niet voor klant" (fase 4): wat de rol viewer ("Meekijker") van een indeling krijgt.
//
// OP DE SERVER, NIET MET CSS. Het blok gaat niet mee in het antwoord dat de viewer krijgt (de
// GET-route en de server-gelezen beginwaarde, lib/indeling/indeling-server.ts). Een blok dat alleen
// verborgen wordt, staat nog in de DOM en in het antwoord; een klant die de broncode opent, leest dan
// het logboek en de to-do's van het bureau.
//
// WEERGAVE, EN MAAR EEN ROUTE DICHT (besluit eigenaar 7 december 2026). Dit bepaalt welke blokken de
// pagina van een viewer TEKENT. Een route waarvan de data UITSLUITEND bij verborgen blokken hoort,
// weigert de viewer bovendien met een 403 (lib/indeling/kijker-toegang.ts, met de tabel blok ->
// routes in de kop); vandaag is dat /api/overzicht/logboek (Logboek en Wat nu). Dat is een slot op
// de ROUTE, niet op de data: notities, to-do's, voorstellen, hypothesen, syncruns en Code Rood leest
// de viewer ook elders met client:read (/api/data, ClientNotes, Bevindingen, /api/sync,
// /api/adoptie/code-rood; LOGBOEK_BRONNEN_ELDERS). Alleen de analyseruns zitten er echt achter. De
// andere blokken lezen data die ook een zichtbaar blok of een kanaaltabblad gebruikt (de blended
// route, /api/data, /api/geo). Een echte datagrens is een besluit over de rol, niet over de indeling.
// Blokken die de viewer wel ziet, bepaalt dezelfde regel als hieronder (kijkerBlokIds), zodat pagina
// en route nooit iets anders zeggen.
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

import { SJABLOON_BLOKKEN, STANDAARD_PER_WEERGAVE, idsVan, voorKlantVan, type BlokInstelling, type DashboardIndeling } from "./sjablonen";
import type { BlokId } from "./catalogus";

const STANDAARD_BEIDE: readonly BlokId[] = [...new Set([...STANDAARD_PER_WEERGAVE.nieuw, ...STANDAARD_PER_WEERGAVE.oud])];

/** De blokken van een sjabloon zonder eigen lijst; Standaard in beide weergaven samen (de viewer wisselt zelf). */
const sjabloonLijst = (i: DashboardIndeling): readonly BlokId[] => (i.sjabloon === "standaard" ? STANDAARD_BEIDE : SJABLOON_BLOKKEN[i.sjabloon]);

/** De indeling zoals de viewer hem krijgt. Ongewijzigd als er niets voor hem verborgen is. */
export function voorKijker(i: DashboardIndeling): DashboardIndeling {
  const lijst: readonly BlokInstelling[] = i.blokken ?? sjabloonLijst(i).map((id) => ({ id }));
  const zichtbaar = lijst.filter(voorKlantVan);
  if (i.blokken === null && zichtbaar.length === lijst.length) return i;
  return { sjabloon: i.sjabloon, blokken: zichtbaar.length > 0 ? zichtbaar : [{ id: "kerncijfers" }] };
}

/** Hetzelfde voor een indeling die er misschien niet is. */
export function voorKijkerOfNiets(i: DashboardIndeling | null): DashboardIndeling | null {
  return i ? voorKijker(i) : null;
}

/**
 * De blokken die een viewer bij deze (geldende) indeling te zien krijgt, in elke weergave. Wat hier
 * niet in staat, tekent zijn pagina niet; de routes van lib/indeling/kijker-toegang.ts weigeren het.
 */
export function kijkerBlokIds(i: DashboardIndeling): ReadonlySet<BlokId> {
  const v = voorKijker(i);
  return new Set(v.blokken ? idsVan(v.blokken) : sjabloonLijst(v));
}
