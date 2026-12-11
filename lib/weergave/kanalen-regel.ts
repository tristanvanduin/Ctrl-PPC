/**
 * De regel "welke kanalen hangen er" bij een klant (Instellingen), en welke kanalen een eigen
 * conversie-selectie krijgen (visuele ronde 11 december 2026, C6, #36 en #21).
 *
 * De regel zei "Geen Meta-, LinkedIn- of Microsoft-account gekoppeld" terwijl de kaarten ernaast
 * cijfers van die kanalen toonden (de demo, of een klant met geïmporteerde data). Nu noemt hij ook
 * de kanalen met cijfers zonder koppeling, met waar die cijfers vandaan komen.
 */
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import { opsomming } from "@/lib/util/tekst";

export type NietGoogleKanaal = Exclude<Kanaal, "google">;

export const KANAAL_NAAM: Record<NietGoogleKanaal, string> = {
  meta: "Meta",
  linkedin: "LinkedIn",
  microsoft: "Microsoft Advertising",
};

const VOLGORDE: NietGoogleKanaal[] = ["meta", "linkedin", "microsoft"];

export function kanalenRegelTekst(
  gekoppeld: readonly NietGoogleKanaal[],
  metData: readonly Kanaal[] | null | undefined,
  demo: boolean,
): string {
  const aan = VOLGORDE.filter((k) => gekoppeld.includes(k));
  const zonderKoppeling = VOLGORDE.filter((k) => !aan.includes(k) && (metData ?? []).includes(k));
  const delen: string[] = [];
  if (aan.length > 0) delen.push(`Gekoppeld: ${opsomming(aan.map((k) => KANAAL_NAAM[k]))}`);
  if (zonderKoppeling.length > 0) {
    const herkomst = demo ? "demodata, geen koppeling" : "geïmporteerd, niet gekoppeld";
    delen.push(`Cijfers van ${opsomming(zonderKoppeling.map((k) => KANAAL_NAAM[k]))} (${herkomst})`);
  }
  if (delen.length === 0) return "Geen Meta-, LinkedIn- of Microsoft-account gekoppeld";
  return delen.join(" · ");
}

/**
 * De kanalen die een conversie-selectie krijgen: met een koppeling of met cijfers. Zolang niet
 * bekend is welke kanalen data hebben (null), alle drie: liever een kaart te veel dan een selectie
 * die niet in te stellen is.
 */
export function kanalenVoorConversieSelectie(metData: readonly Kanaal[] | null | undefined): NietGoogleKanaal[] {
  if (metData == null) return [...VOLGORDE];
  return VOLGORDE.filter((k) => metData.includes(k));
}
