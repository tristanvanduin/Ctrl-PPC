// Alle stapacties met een id: de invoer van stap 13 en het overzicht in de bijlage.
//
// WAAROM
//
// Stap 13 (de synthese, het enige zware model van de maandanalyse) kreeg in de maandrun van
// 8 december alleen de checkpoints en de losse stapconclusies: geen enkele stapactie en geen
// bevinding van stap 1 en 7. Hij moest acties "letterlijk uit de stappen" overnemen die hij niet
// zag, en schreef ze dus zelf opnieuw (met eigen bedragen). Daarna hield de eindlaag er hooguit vier
// over en gooide de rest weg: wat niet als aanbeveling werd gekozen, stond nergens meer.
//
// WAT HIER GEBEURT
//
// 1. Elke actie van stap 1 t/m 12 (behalve stappen zonder data) krijgt een id: A<stap>.<n>; de
//    bevindingen B<stap>.<n>. Stap 13 krijgt die lijst in zijn bericht, met de opdracht een actie te
//    kiezen door het id als eerste tekst van het veld "actie" te zetten.
// 2. De code neemt bij een gekozen id de tekst, de campagne en de bronstap van de stapactie letterlijk
//    over (lib/analysis/maand-aanbevelingen.ts). Een id dat niet in de lijst staat, wordt geweigerd.
//    Gebruikt stap 13 de ids, dan wordt een actie zonder id geen aanbeveling (de synthese kiest, hij
//    schrijft niet opnieuw); gebruikt hij ze helemaal niet, dan geldt de oude volgorde.
// 3. Elke actie krijgt in de bijlage een regel met zijn lot: gekozen als aanbeveling n, niet gekozen,
//    of geweigerd met de reden (segmentdrempel, actiepoort, dubbel, geen object). Niets verdwijnt.

import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { PoortUitkomst } from "@/lib/analysis/actiepoort";

export interface StapactieMetId {
  id: string;
  stap: number;
  actie: string;
  campagne: string | null;
  verwachte_impact: string;
}

export interface BevindingMetId {
  id: string;
  stap: number;
  tekst: string;
}

/** Het id-patroon dat stap 13 gebruikt: "[A9.2]" of "A9.2" aan het begin van het veld. */
const ID_VOORAAN = /^\s*\[?\s*(A\d{1,2}\.\d{1,2})\s*\]?\s*[:\-–—]?\s*/i;
const ID_ERGENS = /\bA\d{1,2}\.\d{1,2}\b/i;

export function stapactieId(stap: number, index: number): string {
  return `A${stap}.${index + 1}`;
}

/** De acties van stap 1 t/m 12 met een id, in stapvolgorde. Stappen zonder data leveren niets. */
export function nummerStapacties(stappen: readonly ParsedStepOutput[], stappenZonderData: readonly number[]): StapactieMetId[] {
  const leeg = new Set(stappenZonderData);
  const uit: StapactieMetId[] = [];
  for (const s of [...stappen].filter((x) => x.stepNumber !== 13).sort((a, b) => a.stepNumber - b.stepNumber)) {
    if (leeg.has(s.stepNumber)) continue;
    s.actions.forEach((a, i) => {
      if (!a.actie?.trim()) return;
      uit.push({ id: stapactieId(s.stepNumber, i), stap: s.stepNumber, actie: a.actie.trim(), campagne: a.campagne, verwachte_impact: a.verwachte_impact ?? "" });
    });
  }
  return uit;
}

/** De bevindingen per stap (hooguit drie) met een id, als context voor stap 13. */
export function nummerBevindingen(stappen: readonly ParsedStepOutput[], stappenZonderData: readonly number[]): BevindingMetId[] {
  const leeg = new Set(stappenZonderData);
  const uit: BevindingMetId[] = [];
  for (const s of [...stappen].filter((x) => x.stepNumber !== 13).sort((a, b) => a.stepNumber - b.stepNumber)) {
    if (leeg.has(s.stepNumber)) continue;
    s.findings.slice(0, 3).forEach((f, i) => {
      const verandering = f.change_pct != null ? ` (${f.change_pct > 0 ? "+" : ""}${f.change_pct}%)` : "";
      uit.push({ id: `B${s.stepNumber}.${i + 1}`, stap: s.stepNumber, tekst: `[${f.severity}] ${f.entity_name}: ${f.metric}${verandering}: ${f.cause}` });
    });
  }
  return uit;
}

/** Het blok voor het bericht van stap 13. Leeg als er geen enkele stapactie is. */
export function stapactieLijstVoorSynthese(
  acties: readonly StapactieMetId[],
  bevindingen: readonly BevindingMetId[],
  /** De actiepoort: een actie die hij weigert, staat erbij als niet kiesbaar, met de reden. */
  keur?: (actie: { handeling: string; campagne: string | null; impact: string }) => PoortUitkomst
): string {
  if (acties.length === 0) return "";
  const regels = acties.map((a) => {
    const oordeel = keur?.({ handeling: a.actie, campagne: a.campagne, impact: a.verwachte_impact });
    const noot = oordeel?.uitkomst === "weg"
      ? ` (NIET KIESBAAR: ${oordeel.reden ?? "past niet bij de biedstrategie"})`
      // Jury 18 december, punt 9: een deel draait een recente wijziging terug of is een evaluatie ervan; alleen de rest telt.
      : oordeel?.handeling ? ` (ALLEEN DIT DEEL TELT: "${oordeel.handeling}"; de rest is een evaluatiepunt)${oordeel.uitkomst === "voorwaarde" && oordeel.voorwaarde ? ` (alleen met voorwaarde: ${oordeel.voorwaarde})` : ""}`
      : oordeel?.uitkomst === "voorwaarde" && oordeel.voorwaarde ? ` (alleen met voorwaarde: ${oordeel.voorwaarde})` : "";
    return `- [${a.id}] stap ${a.stap}${a.campagne ? `, campagne ${a.campagne}` : ""}: ${a.actie}${noot}`;
  });
  const bev = bevindingen.map((b) => `- [${b.id}] stap ${b.stap}: ${b.tekst}`);
  return [
    "## Alle stapacties (kies hieruit, met id)",
    "Kies de acties voor de sprint uit deze lijst. Een actie met NIET KIESBAAR weigert de code (de biedstrategie van de campagne past hem niet toe); kies die niet. Zet bij elke gekozen actie het id als eerste tekst van het veld \"actie\", bijvoorbeeld \"[A10.1] ...\". De code neemt de tekst, de campagne en de bronstap van die stapactie letterlijk over; wat je na het id schrijft, telt niet als nieuwe handeling. Een id dat niet in deze lijst staat, wordt geweigerd, en een actie zonder id wordt geen aanbeveling. Je mag de volgorde bepalen en je keuze in het verhaal motiveren.",
    "",
    ...regels,
    ...(bev.length > 0 ? ["", "## Bevindingen per stap (context, met id)", ...bev] : []),
  ].join("\n");
}

/** Het id vooraan een actie van stap 13, of null. */
export function idVooraan(actie: string): string | null {
  const m = actie.match(ID_VOORAAN);
  return m ? m[1].toUpperCase() : null;
}

/** De actie zonder het id vooraan ("[A10.1] Verlaag ..." -> "Verlaag ..."). */
export function zonderIdVooraan(actie: string): string {
  return actie.replace(ID_VOORAAN, "").trim();
}

/** Of de tekst ergens een id in de vorm A<stap>.<n> noemt (ook als het niet vooraan staat). */
export function noemtId(actie: string): boolean {
  return ID_ERGENS.test(actie);
}

/** Het lot van één actie in de eindlaag, voor het overzicht in de bijlage. */
export interface ActieLot {
  id: string;
  stap: number;
  actie: string;
  campagne: string | null;
  lot: string;
}

/**
 * Het lot in klanttaal, voor de bijlage van het rapport. Het lot zelf (met regel-id, "actiepoort",
 * "eindlaag", "S13.1 kiest A10.1") is de werking van de pijplijn; die blijft in actie_loten van de
 * gestructureerde uitvoer, niet in het rapport voor de klant.
 */
export function klantLot(lot: string): string {
  const aanbeveling = lot.match(/^aanbeveling (\d+)(.*)$/);
  if (aanbeveling) {
    const extra = [/met voorwaarde/.test(aanbeveling[2]) ? "met een voorwaarde" : "", /aangevuld/.test(aanbeveling[2]) ? "aangevuld" : ""].filter(Boolean);
    return `aanbeveling ${aanbeveling[1]}${extra.length > 0 ? ` (${extra.join(", ")})` : ""}`;
  }
  const poort = lot.match(/^geweigerd door de actiepoort \([^)]*\):\s*(.*)$/);
  if (poort) return `niet opgenomen: niet uitvoerbaar met de huidige biedstrategie${poort[1] ? ` (${poort[1].replace(/[.\s]+$/, "")})` : ""}`;
  if (/^opgenomen in de meetcontrole/.test(lot)) return "opgenomen in de controle van de conversiemeting (aanbeveling 1)";
  if (/^niet gekozen/.test(lot)) return "niet opgenomen: valt buiten de prioriteiten van deze maand";
  if (/drempel voor een apparaat- of uuradvies/.test(lot)) return "niet opgenomen: te weinig data in dit segment voor een apparaat- of uuradvies";
  if (/^dubbel/.test(lot)) return "niet opgenomen: staat al in een andere aanbeveling";
  if (/geen concreet object/.test(lot)) return "niet opgenomen: noemt geen concrete campagne";
  if (/datagat/.test(lot)) return "niet opgenomen: een punt voor de dataverwerking, geen advies";
  if (/evaluatie zonder handeling/.test(lot)) return "niet opgenomen: een evaluatie, geen handeling";
  return "niet opgenomen";
}

/**
 * Het overzicht als losse regels per stap, voor de bijlage (buildAppendixMarkdown), in klanttaal en
 * zonder ids. De loten van stap 13 (welke stapactie hij koos) zijn de werking van de pijplijn en
 * staan er niet in; wat hij koos, staat bij de stapactie zelf als aanbeveling.
 */
export function lotRegelsPerStap(loten: readonly ActieLot[]): Map<number, string[]> {
  const uit = new Map<number, string[]>();
  for (const l of loten) {
    if (l.stap === 13) continue;
    const regels = uit.get(l.stap) ?? [];
    regels.push(`- ${l.actie}${l.campagne ? ` (${l.campagne})` : ""}: ${klantLot(l.lot)}`);
    uit.set(l.stap, regels);
  }
  return uit;
}
