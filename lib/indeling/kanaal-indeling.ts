// De indeling van een KANAALTABBLAD (dashboard-indelingen fase 7): de validator, de lezer, de keten
// (adres, klant, bureau, product), de vraag "tekent dit de standaardopmaak", en wat een viewer krijgt.
// Zuiver, zonder React en zonder database: de route, de server, de editor en de pagina lezen dezelfde
// regels. De blokken zelf staan in lib/indeling/kanaal-catalogus.ts.
//
// ── ANDERS DAN HET OVERZICHT ────────────────────────────────────────────────
//
// Een kanaal heeft geen eigen sjabloon (bij één kanaal geeft het sjabloon van de KLANT wel een laag in de
// keten, de kanaalvariant: kanaal-sjabloon.ts). Een kanaalindeling is dus altijd een lijst blokken, of niets (de
// productstandaard: de JSX van vandaag). "Terug naar standaard" is geen keuze maar een volg-rij in de
// opslag (lib/indeling/keuze-opslag.ts), en leest hier als geen keuze. Een blok kent alleen `id` en
// `voorKlant`: geen kanaalonderdeel volgt een metric (dezelfde regel als METRIC_KEUZE op het Overzicht).
//
// ── STANDAARD-GELIJK IS DE STANDAARDOPMAAK ──────────────────────────────────
//
// Een opgeslagen lijst die, na het weglaten van wat bij deze klant niets toont, id voor id gelijk is
// aan de standaard van de weergave, tekent de standaardopmaak, niet het raster. Anders sprong de pagina
// na "blok uit, blok weer aan, Opslaan" stil naar het raster, en na het weghalen van een blok dat er
// niet eens stond (de beursweken zonder beurs). `voorKlant` telt daarbij niet mee: wie de lijst krijgt,
// ziet elk blok erin; een viewer krijgt de lijst al zonder de verborgen blokken (voorKijkerKanaal), en
// die is dan niet meer gelijk. Afwijking van de spec (die "zonder voorKlant-afwijking" eiste): een oogje
// dicht veranderde zo voor de beheerder de hele opmaak, terwijl hij precies hetzelfde zag.

import { z } from "zod";
import type { Kanaal } from "@/lib/kanalen/beschikbaar";
import type { Weergave } from "./catalogus";
import {
  KANAAL_STANDAARD, MAX_BLOKKEN, VERGRENDELD_IN_KANAALSTANDAARD, isKanaalBlokId, kanaalBlokkenMetData, kanaalDefinitie,
  type KanaalBlokContext, type KanaalBlokId,
} from "./kanaal-catalogus";
import { blokIdVan } from "./valideer";

export interface KanaalBlokInstelling {
  id: KanaalBlokId;
  /** false = "niet voor klant": de server laat het blok weg voor de rol viewer. */
  voorKlant?: boolean;
}

/** "sjabloon": de kanaalvariant van het sjabloon van de klant, alleen bij één kanaal (kanaal-sjabloon.ts). */
export type KanaalIndelingBron = "url" | "keuze" | "sjabloon" | "bureau" | "product";

/**
 * De kanaalvariant van het sjabloon als laag in de keten (alleen bij één kanaal, kanaal-sjabloon.ts).
 * `blokken` null = de productstandaard (Standaard in de adresbalk). `naBureau`: het sjabloon komt uit de
 * bureaustandaard, en dan gaat de kanaalindeling van het bureau voor; een keuze van de klant (of de
 * adresbalk) gaat juist voor de kanaalindeling van het bureau.
 */
export interface KanaalSjabloonLaag {
  blokken: KanaalBlokInstelling[] | null;
  naBureau: boolean;
}

/** Ziet de klant (de rol viewer) dit blok? Het blok zelf, anders de standaard uit de catalogus. */
export function voorKlantVanKanaal(k: Kanaal, b: KanaalBlokInstelling): boolean {
  return b.voorKlant ?? !kanaalDefinitie(k, b.id).nietVoorKlant;
}

const BlokInvoer = z.union([z.string(), z.object({ id: z.string(), voorKlant: z.boolean().optional() }).strict()]);
const KanaalInvoer = z.object({ blokken: z.array(BlokInvoer) });

export type KanaalValidatie =
  | { ok: true; blokken: KanaalBlokInstelling[]; weggelaten: string[] }
  | { ok: false; fout: string };

function alsInstelling(id: KanaalBlokId, voorKlant: unknown): KanaalBlokInstelling {
  const b: KanaalBlokInstelling = { id };
  if (typeof voorKlant === "boolean") b.voorKlant = voorKlant;
  return b;
}

/**
 * Voor wat er OPGESLAGEN gaat worden. Weigert met de reden; een onbekend id (ook een id van een ander
 * kanaal) valt stil weg en staat in `weggelaten`. `vergrendeld` alleen voor de test.
 */
export function valideerKanaalIndeling(k: Kanaal, ruw: unknown, vergrendeld: readonly KanaalBlokId[] = VERGRENDELD_IN_KANAALSTANDAARD[k]): KanaalValidatie {
  const p = KanaalInvoer.safeParse(ruw);
  if (!p.success) {
    const metric = p.error.issues.some((i) => i.code === "unrecognized_keys" || i.code === "invalid_union");
    return { ok: false, fout: metric ? "een kanaalblok kent alleen id en voorKlant" : `ongeldige indeling: ${p.error.issues.map((i) => `${i.path.join(".") || "invoer"}: ${i.message}`).join("; ")}` };
  }
  const weggelaten: string[] = [];
  const blokken: KanaalBlokInstelling[] = [];
  for (const b of p.data.blokken) {
    const id = typeof b === "string" ? b : b.id;
    if (!isKanaalBlokId(k, id)) { weggelaten.push(id); continue; }
    if (blokken.some((x) => x.id === id)) return { ok: false, fout: `het blok ${kanaalDefinitie(k, id).naam} staat er twee keer in` };
    blokken.push(typeof b === "string" ? { id } : alsInstelling(id, b.voorKlant));
  }
  if (blokken.length > MAX_BLOKKEN) return { ok: false, fout: `hooguit ${MAX_BLOKKEN} blokken, dit zijn er ${blokken.length}` };
  if (blokken.length === 0) return { ok: false, fout: "een indeling zonder blokken" };
  const weg = vergrendeld.filter((id) => !blokken.some((b) => b.id === id));
  if (weg.length > 0) {
    return { ok: false, fout: `${weg.map((id) => kanaalDefinitie(k, id).naam).join(", ")} kan niet uit de standaard: de cijfercontrole leest daar zijn merktekens` };
  }
  const verborgen = blokken.find((b) => vergrendeld.includes(b.id) && !voorKlantVanKanaal(k, b));
  if (verborgen) return { ok: false, fout: `${kanaalDefinitie(k, verborgen.id).naam} kan in de standaard niet voor de klant verborgen worden` };
  return { ok: true, blokken, weggelaten };
}

/**
 * Voor wat er al STAAT (de opslag, het antwoord van de server). Nooit een fout: geen lijst is null,
 * onbekend en dubbel vallen weg, na twaalf wordt afgekapt. Leeg is null (geen keuze), behalve met
 * `leegMag`: het antwoord aan een viewer voor wie alles verborgen is (een leeg raster).
 */
export function leesKanaalIndeling(k: Kanaal, blokken: unknown, opties: { leegMag?: boolean } = {}): KanaalBlokInstelling[] | null {
  if (!Array.isArray(blokken)) return null;
  const schoon: KanaalBlokInstelling[] = [];
  for (const b of blokken) {
    const id = blokIdVan(b);
    if (!isKanaalBlokId(k, id) || schoon.some((x) => x.id === id)) continue;
    const o = typeof b === "object" && b ? (b as { voorKlant?: unknown }) : {};
    schoon.push(alsInstelling(id, o.voorKlant));
    if (schoon.length === MAX_BLOKKEN) break;
  }
  if (schoon.length > 0) return schoon;
  return opties.leegMag && blokken.length === 0 ? [] : null;
}

/**
 * Welke indeling een kanaaltabblad toont: de adresbalk, dan de keuze van de klant voor dit kanaal, dan
 * de bureaustandaard voor dit kanaal, dan de productstandaard (blokken null: de JSX van vandaag).
 * Bij één kanaal zit daartussen de kanaalvariant van het sjabloon (`sjabloon`, besluit eigenaar 12
 * december 2026): na de eigen keuze van de klant (die wint), vóór de kanaalindeling van het bureau als
 * het sjabloon van de klant komt, erna als het uit de bureaustandaard komt.
 * `undefined` (laadt nog, niet te lezen) en `null` tellen als niets. Een LEGE lijst telt als keuze: dat
 * is het antwoord aan een viewer voor wie alles op dit kanaal verborgen is, en anders kreeg hij de
 * standaard terug (met de blokken die het bureau voor hem verborg, als die erin staan).
 */
export function kiesKanaalIndeling(p: {
  url: KanaalBlokInstelling[] | "standaard" | null;
  keuze: readonly KanaalBlokInstelling[] | null | undefined;
  bureau: readonly KanaalBlokInstelling[] | null | undefined;
  sjabloon?: KanaalSjabloonLaag | null;
}): { blokken: KanaalBlokInstelling[] | null; bron: KanaalIndelingBron } {
  // "Niet voor klant" van de kanaalindeling van het bureau gaat mee naar de variant (review 12 december 2026):
  // wat het bureau op dit kanaal voor de klant verborg, blijft verborgen als het sjabloon de blokken zet.
  // Een vlag die de variant zelf al draagt (false, van het Overzicht van de klant) gaat voor.
  const laag = (s: KanaalSjabloonLaag) => ({ blokken: s.blokken ? s.blokken.map((b) => metVlagVan(b, p.bureau)) : null, bron: "sjabloon" as const });
  if (p.url === "standaard") return { blokken: null, bron: "url" };
  if (p.url) return { blokken: p.url.map((b) => ({ ...b })), bron: "url" };
  if (p.keuze !== null && p.keuze !== undefined) return { blokken: p.keuze.map((b) => ({ ...b })), bron: "keuze" };
  if (p.sjabloon && !p.sjabloon.naBureau) return laag(p.sjabloon);
  if (p.bureau !== null && p.bureau !== undefined) return { blokken: p.bureau.map((b) => ({ ...b })), bron: "bureau" };
  if (p.sjabloon) return laag(p.sjabloon);
  return { blokken: null, bron: "product" };
}

/** Het blok met de voorKlant-vlag uit `bron` (de kanaalindeling van het bureau), tenzij het blok al verborgen is. */
function metVlagVan(b: KanaalBlokInstelling, bron: readonly KanaalBlokInstelling[] | null | undefined): KanaalBlokInstelling {
  if (b.voorKlant === false) return { ...b };
  const daar = bron?.find((x) => x.id === b.id);
  return typeof daar?.voorKlant === "boolean" ? { ...b, voorKlant: daar.voorKlant } : { ...b };
}

/**
 * Tekent deze lijst de standaardopmaak van het tabblad? Null altijd; anders als hij na het weglaten van
 * wat bij deze klant niets toont, id voor id de standaard van deze weergave is (zie de kop).
 */
export function isKanaalStandaardOpmaak(k: Kanaal, blokken: readonly KanaalBlokInstelling[] | null, w: Weergave, c: KanaalBlokContext): boolean {
  if (blokken === null) return true;
  const lijst = kanaalBlokkenMetData(k, blokken.map((b) => b.id), c);
  const standaard = kanaalBlokkenMetData(k, KANAAL_STANDAARD[k][w], c);
  return lijst.length === standaard.length && lijst.every((id, i) => id === standaard[i]);
}

/** De rastertekst voor het tabblad: null = de standaardopmaak, "" = een leeg raster. */
export function kanaalRasterTekst(k: Kanaal, blokken: readonly KanaalBlokInstelling[] | null, w: Weergave, c: KanaalBlokContext): string | null {
  if (blokken === null || isKanaalStandaardOpmaak(k, blokken, w, c)) return null;
  return blokken.map((b) => b.id).join(",");
}

/**
 * Wat een viewer van een kanaalindeling krijgt: zonder de blokken "niet voor klant". null (de
 * productstandaard) blijft null: geen enkele standaard bevat een blok dat standaard niet voor de klant
 * is (de test bewijst dat). Blijft er niets over, dan een lege lijst: een leeg raster onder de kop.
 */
export function voorKijkerKanaal(k: Kanaal, blokken: readonly KanaalBlokInstelling[] | null): KanaalBlokInstelling[] | null {
  if (blokken === null) return null;
  return blokken.filter((b) => isKanaalBlokId(k, b.id) && voorKlantVanKanaal(k, b)).map((b) => ({ ...b }));
}

/**
 * De lijst die een kanaaltabblad tekent (vóór kanaalRasterTekst), met de regels voor een viewer:
 *
 * - Geen viewer: de keten van kiesKanaalIndeling, de adresbalk voorop.
 * - Viewer, de kanaalrijen nog niet gelezen (te laat, of niet te lezen): een LEGE lijst, dus een leeg
 *   raster onder de kop. Bewust strenger dan het Overzicht (dat valt bij een onleesbare indeling terug
 *   op de productstandaard zonder de blokken "niet voor klant"): een kanaalrij die niet te lezen is, kan
 *   een blok uit de standaard voor de klant verbergen (pacing, geo), en dat kwam met de standaard terug.
 *   Leeg is hier niet stil: de hook vraagt het nog één keer (KANAAL_LEESPOGINGEN), en lukt dat niet,
 *   dan zet client-dashboard een melding met "Opnieuw proberen" op het tabblad (kanalenMislukt).
 * - Viewer met een geldende lijst (die de server al zonder de verborgen blokken gaf): de adresbalk mag
 *   die alleen INPERKEN. ?kanaalindeling=standaard of ?indeling=standaard geeft de geldende lijst, een
 *   lijst uit de adresbalk alleen de blokken die er ook in staan. Anders haalde een viewer met de
 *   adresbalk een blok terug dat het bureau op "niet voor klant" zette (de server liet het weg, dus de
 *   browser weet niet meer dat het er was).
 * - Viewer zonder geldende lijst (de productstandaard): de adresbalk zoals voor iedereen; de standaard
 *   bevat geen blok dat standaard niet voor de klant is, en voorKijkerKanaal haalt de rest weg.
 * - Bij één kanaal (kanaal-sjabloon.ts): `sjabloon` is de opgeslagen sjabloonlaag, `sjabloonUrl` die van
 *   ?indeling=sjabloon:. Geen viewer: de adresbalk vervangt de opgeslagen laag. Een viewer: de opgeslagen
 *   laag hoort bij zijn geldende lijst, en het sjabloon uit de adresbalk is een lijst uit de adresbalk
 *   (alleen inperken), behalve als zijn eigen kanaalkeuze toch al wint.
 */
export function kanaalLijstVoorPagina(k: Kanaal, p: {
  url: KanaalBlokInstelling[] | "standaard" | null;
  keuze: readonly KanaalBlokInstelling[] | null | undefined;
  bureau: readonly KanaalBlokInstelling[] | null | undefined;
  kijker: boolean;
  /** Zijn de kanaalrijen gelezen (indeling.kanalenGelezen)? */
  gelezen: boolean;
  sjabloon?: KanaalSjabloonLaag | null;
  sjabloonUrl?: KanaalSjabloonLaag | null;
}): KanaalBlokInstelling[] | null {
  if (!p.kijker) return kiesKanaalIndeling({ url: p.url, keuze: p.keuze, bureau: p.bureau, sjabloon: p.sjabloonUrl ?? p.sjabloon }).blokken;
  if (!p.gelezen) return [];
  const geldend = kiesKanaalIndeling({ url: null, keuze: p.keuze, bureau: p.bureau, sjabloon: p.sjabloon }).blokken;
  const metKeuze = p.keuze !== null && p.keuze !== undefined;
  const url: KanaalBlokInstelling[] | "standaard" | null = p.url ?? (p.sjabloonUrl && !metKeuze ? (p.sjabloonUrl.blokken ?? "standaard") : null);
  let lijst: KanaalBlokInstelling[] | null;
  if (geldend === null) lijst = kiesKanaalIndeling({ url, keuze: null, bureau: null }).blokken;
  else if (url === null || url === "standaard") lijst = geldend;
  else {
    const toegestaan = new Map(geldend.map((b) => [b.id, b] as const));
    lijst = url.filter((b) => toegestaan.has(b.id)).map((b) => ({ ...toegestaan.get(b.id)! }));
  }
  return voorKijkerKanaal(k, lijst);
}

/** ?kanaalindeling=: een vaste indeling voor het kanaal dat getoond wordt (de poorten). */
export const KANAAL_INDELING_PARAM = "kanaalindeling";

/**
 * Wat de adresbalk voor dit kanaal zegt. `kanaalParam` (?kanaalindeling=, alleen voor het getoonde
 * kanaal): "standaard", of "blokken:<id>,<id>" door de validator (ongeldig telt als geen parameter).
 * Daarna ?indeling=standaard: dat zet ook elk kanaaltabblad op de productstandaard (één parameter voor
 * "wat er altijd stond"). `sjabloon:` en `blokken:` van ?indeling= raken de kanaaltabbladen hier niet; bij één
 * kanaal zet `sjabloon:` wel het enige kanaaltabblad, als laag (kanaalSjabloonLagen in kanaal-sjabloon.ts).
 */
export function kanaalIndelingUitUrl(k: Kanaal, kanaalParam: string | null | undefined, indelingParam: string | null | undefined): KanaalBlokInstelling[] | "standaard" | null {
  const w = (kanaalParam ?? "").trim();
  if (w === "standaard") return "standaard";
  if (w.startsWith("blokken:")) {
    const v = valideerKanaalIndeling(k, { blokken: w.slice("blokken:".length).split(",").map((s) => s.trim()).filter(Boolean) });
    if (v.ok) return v.blokken;
  }
  return (indelingParam ?? "").trim() === "standaard" ? "standaard" : null;
}
