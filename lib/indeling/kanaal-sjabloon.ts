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

// ── Wat het sjabloon op een kanaaltabblad ZICHTBAAR doet (ronde op een echte klant, 11 december 2026) ──
//
// De kaartjes beloofden "Na opslaan geldt Leadgen B2B voor de hele klant: het Overzicht en de woorden op
// elk tabblad". Bij een klant met één kanaal is er geen Overzicht (geen tabblad Alle kanalen: het
// Overzicht IS het kanaaltabblad, en dat kent geen sjabloon, kanaal-indeling.ts). De woorden volgen het
// sjabloon alleen zonder omzet (kanaaltaal.ts). Zo deden vijf sjablonen op een klant met alleen Google en
// met omzet zichtbaar niets, terwijl de zin het tegendeel zei. De sjabloonblokken op het kanaaltabblad
// zelf tekenen is een ontwerpbesluit (welke kanaalblokken bij welk sjabloon); tot dat besluit zegt de
// editor eerlijk wat er gebeurt.

export type SjabloonEffect = "overzicht-en-woorden" | "alleen-woorden" | "niets-zichtbaar";

/**
 * Wat opslaan van een ander sjabloon op dit tabblad zichtbaar maakt. `eenKanaal`: de klant heeft geen
 * tabblad Alle kanalen. `heeftOmzet` null (nog niet bekend) telt als omzet, zoals kiesKanaaltaal.
 */
export function sjabloonEffectOpKanaal(p: { eenKanaal: boolean; heeftOmzet: boolean | null }): SjabloonEffect {
  if (!p.eenKanaal) return "overzicht-en-woorden";
  return p.heeftOmzet === false ? "alleen-woorden" : "niets-zichtbaar";
}

/** De zin onder de kaartjes. `gekozen` null of gelijk aan het huidige: de algemene zin. */
export function sjabloonEffectZin(effect: SjabloonEffect, gekozenLabel: string | null): string {
  if (effect === "overzicht-en-woorden") {
    return gekozenLabel
      ? `Na opslaan geldt ${gekozenLabel} voor de hele klant: het Overzicht en de woorden op elk tabblad.`
      : "Het sjabloon geldt voor de hele klant, niet alleen voor dit tabblad.";
  }
  const basis = "Deze klant heeft één kanaal en dus geen tabblad Alle kanalen: de blokken van een sjabloon staan alleen daar, en dit tabblad houdt zijn eigen blokken (stap 2).";
  if (effect === "alleen-woorden") return `${basis} Het sjabloon bepaalt hier alleen de woorden in de kerncijfers (leads of conversies).`;
  return `${basis} Met omzet blijven ook de woorden die van omzet: ${gekozenLabel ? `${gekozenLabel} opslaan` : "een ander sjabloon"} verandert op dit tabblad niets zichtbaars, dus hier valt geen sjabloon te kiezen.`;
}

/**
 * Mag de editor hier een sjabloon laten kiezen? Niet als opslaan niets zichtbaars doet: dan liet hij een
 * keuze opslaan waarvan hij zelf zei dat die niets doet (review 11 december 2026). Welke kanaalblokken bij
 * welk sjabloon horen, is een OPEN ontwerpbesluit van de eigenaar; tot dat besluit staat de keuze uit.
 */
export function sjabloonKiesbaar(effect: SjabloonEffect): boolean {
  return effect !== "niets-zichtbaar";
}
