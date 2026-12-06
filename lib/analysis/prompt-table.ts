/**
 * Rijen naar een tabel voor in een prompt, in plaats van JSON.
 *
 * Waarom: `JSON.stringify(rows, null, 2)` schrijft voor elke rij opnieuw alle veldnamen uit.
 * Gemeten op een batch van 100 zoektermen met zeven velden: 35% van de tekens waren veldnamen
 * (700 keer herhaald), 16% inspringing, en 49% werkelijke data. De kolomnamen één keer bovenaan
 * zetten scheelt ruim de helft van de tekens zonder dat er informatie verdwijnt.
 *
 * Twee dingen waar het hier op aankomt:
 *
 *   1. `null` blijft zichtbaar als `null`. Een leeg vakje leest een model als nul of als "niet
 *      van toepassing", en juist het verschil tussen "gemeten nul" en "niets gemeten" is waar
 *      deze codebase de meeste stille fouten had. Een CPA die ontbreekt omdat er geen conversies
 *      waren is geen goedkope CPA.
 *   2. Niet elke structuur is een tabel. Geneste objecten, ongelijke sleutels of een enkel object
 *      vallen terug op JSON. Een tabel forceren op data die er niet in past kost nauwkeurigheid
 *      en dat weegt niet op tegen tokens.
 */

/** Waarden die zich als één cel laten schrijven. */
function isPlatteWaarde(v: unknown): boolean {
  return v === null || v === undefined || typeof v === "string" || typeof v === "number" || typeof v === "boolean";
}

/**
 * Leent deze verzameling zich voor een tabel? Dat vraagt om een niet-lege array van objecten met
 * uitsluitend platte waarden. Bij twijfel: nee.
 */
export function isTabelbaar(data: unknown): data is Record<string, unknown>[] {
  if (!Array.isArray(data) || data.length === 0) return false;
  for (const rij of data) {
    if (rij === null || typeof rij !== "object" || Array.isArray(rij)) return false;
    for (const waarde of Object.values(rij as Record<string, unknown>)) {
      if (!isPlatteWaarde(waarde)) return false;
    }
  }
  return true;
}

/**
 * De kolommen: alle sleutels die ergens voorkomen, in de volgorde waarin ze voor het eerst
 * opduiken. Rijen hoeven dus niet dezelfde velden te hebben; een ontbrekend veld wordt een lege
 * cel en dat is iets anders dan een expliciete `null`.
 */
function kolommenVan(rijen: Record<string, unknown>[]): string[] {
  const kolommen: string[] = [];
  const gezien = new Set<string>();
  for (const rij of rijen) {
    for (const sleutel of Object.keys(rij)) {
      if (!gezien.has(sleutel)) { gezien.add(sleutel); kolommen.push(sleutel); }
    }
  }
  return kolommen;
}

/** Tabs en regeleindes in een waarde zouden de kolomindeling breken. */
function cel(waarde: unknown): string {
  if (waarde === null) return "null";
  if (waarde === undefined) return "";
  return String(waarde).replace(/[\t\n\r]+/g, " ");
}

export interface TabelOpties {
  /** Hoogste aantal rijen dat meegaat. Daarboven wordt afgekapt met een expliciete melding. */
  maxRijen?: number;
  /**
   * Laat de technische kolommen (TECHNISCHE_KOLOMMEN) weg en de kolommen die in elke getoonde rij
   * leeg zijn, met één regel eronder die de lege bij naam noemt. Standaard uit: zonder deze optie
   * is de uitvoer byte voor byte die van voorheen.
   *
   * Waarom het mag: de dagtabellen van Meta, LinkedIn en Microsoft komen met `select("*")` en
   * dragen per rij een klant-id, een altijd lege `raw` en twee tijdstempels; op de demo zijn er
   * daarnaast 14 tot 21 kolommen overal `null`. In weekly stap 3 was dat het grootste deel van de
   * invoer. Waarom de regel eronder moet: een kolom die verdwijnt zonder melding leest als "bestaat
   * niet" of erger als 0, en het verschil tussen niet gemeten en 0 is precies wat `null` bewaakt.
   */
  compact?: boolean;
  /**
   * Alleen met `compact`: de regel(s) onder de tabel voor de lege kolommen, in plaats van
   * nietGemetenRegel. Voor een tabel die een uitsnede van een groter venster is: daar kan een kolom
   * die in de getoonde rijen leeg is, eerder wel gemeten zijn, en dan klopt "niet gemeten" niet.
   */
  voet?: (leeg: readonly string[]) => string;
}

/**
 * Kolommen zonder betekenis voor de analyse. `entity_id` en `entity_urn` staan hier bewust NIET:
 * die onderscheiden twee campagnes met dezelfde naam.
 */
export const TECHNISCHE_KOLOMMEN: readonly string[] = ["client_id", "raw", "created_at", "updated_at"];

/** De regel onder een compacte tabel; ook gebruikt waar een tabel zelf kolommen samenvat. */
export function nietGemetenRegel(kolommen: readonly string[]): string {
  return kolommen.length > 0 ? `niet gemeten in deze periode: ${kolommen.join(", ")}` : "";
}

/**
 * Rijen als tab-gescheiden tabel. Valt terug op compacte JSON zodra de vorm zich niet leent.
 * De uitvoer is bedoeld om binnen een ```-blok in een prompt te staan.
 */
export function toPromptTable(data: unknown, opties: TabelOpties = {}): string {
  if (!isTabelbaar(data)) {
    // Geen tabel: dan liever compacte JSON dan met inspringing. Dat scheelt nog altijd de
    // witruimte zonder dat er iets aan de structuur verandert.
    return JSON.stringify(data ?? null);
  }

  const alle = data;
  const max = opties.maxRijen ?? alle.length;
  const rijen = alle.slice(0, max);
  const alleKolommen = kolommenVan(rijen);
  // Leeg = in geen enkele getoonde rij een waarde. Een kolom met ergens een 0 blijft staan: 0 is
  // gemeten.
  const leeg = opties.compact
    ? alleKolommen.filter((k) => !TECHNISCHE_KOLOMMEN.includes(k) && rijen.every((r) => r[k] === null || r[k] === undefined))
    : [];
  const kolommen = opties.compact
    ? alleKolommen.filter((k) => !TECHNISCHE_KOLOMMEN.includes(k) && !leeg.includes(k))
    : alleKolommen;

  const regels = [kolommen.join("\t")];
  let heeftNull = false;
  for (const rij of rijen) {
    regels.push(kolommen.map((k) => {
      const w = rij[k];
      if (w === null) heeftNull = true;
      return cel(w);
    }).join("\t"));
  }

  // De uitleg over null kost tokens, dus hij komt er alleen bij als er werkelijk een null in
  // staat. Zonder die regel leest een model een lege of afwijkende waarde al snel als nul.
  const kop = heeftNull
    ? "Tab-gescheiden. `null` betekent niet gemeten — dat is iets anders dan de waarde 0.\n"
    : "";
  const staart = alle.length > rijen.length
    ? `\n(${alle.length - rijen.length} van de ${alle.length} rijen niet getoond)`
    : "";

  const voet = leeg.length > 0 ? (opties.voet ?? nietGemetenRegel)(leeg) : "";
  const nietGemeten = voet ? `\n${voet}` : "";

  return `${kop}${regels.join("\n")}${staart}${nietGemeten}`;
}

/**
 * Een compleet blok met kop, klaar om in een prompt te plakken — inclusief de afbakening.
 * Geeft een lege string terug als er geen rijen zijn, zodat de aanroeper geen kop overhoudt
 * boven een leeg blok.
 */
export function promptTableSection(titel: string, data: unknown): string {
  if (Array.isArray(data) && data.length === 0) return "";
  return `## ${titel}\n\`\`\`\n${toPromptTable(data)}\n\`\`\``;
}
