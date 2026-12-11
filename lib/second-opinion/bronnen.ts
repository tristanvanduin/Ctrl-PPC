/**
 * Elke bron van de Second Opinion krijgt een status: geladen, leeg, mislukt of niet opgehaald.
 *
 * WAAROM
 *
 * Op Meubelvoorbeeld.com (8 december 2026) gaf de Google Ads API een 429 ("Retry in 37582
 * seconds"). De evaluator ving dat met `catch {}` en `.catch(() => [])`, en de lege lijst werd een
 * bewering over het account: #9 "Geen conversie-acties gevonden in account", terwijl november 80,6
 * conversies had en een campagne op tCPA bood. Een mislukte aanroep is geen meting. Het onderscheid
 * tussen "er is niets" (leeg) en "we weten het niet" (mislukt, niet opgehaald) gaat hier niet meer
 * verloren, en een controlepunt dat op zo'n bron rust, staat op "Niet beoordeeld" met de reden.
 */

export type BronStatus = "geladen" | "leeg" | "mislukt" | "niet_opgehaald";

export type BronSleutel =
  | "accountMaand"
  | "conversieacties"
  | "conversiePerActie"
  | "campagnes"
  | "zoekwoorden"
  | "impressieaandeel"
  | "netwerk"
  | "advertenties"
  | "producten"
  | "assetgroepen"
  | "zoektermen"
  | "uitsluitingen"
  | "campagneMaand"
  | "geo"
  | "pmaxNetwerk"
  | "pmaxAssets"
  | "pmaxPlaatsingen"
  | "locatietargeting"
  | "urlUitbreiding"
  | "shoppingPrioriteit"
  | "targetingInstellingen"
  | "frequentie";

export interface BronInfo {
  sleutel: BronSleutel;
  status: BronStatus;
  /** De foutmelding of de reden van niet ophalen; leeg bij geladen. */
  detail?: string;
}

interface BronDefinitie {
  label: string;
  /** Een kernbron: faalt hij, dan is de hele run onvolledig. */
  kern: boolean;
  /** Gaat over het venster (een maandtabel), niet over de huidige instellingen. */
  venster: boolean;
}

export const BRONNEN: Record<BronSleutel, BronDefinitie> = {
  accountMaand: { label: "accountcijfers per maand", kern: true, venster: true },
  conversieacties: { label: "conversieacties", kern: true, venster: false },
  // Geen kern: zonder deze bron vallen #9, #10 en #50 terug op de accountcijfers (en zeggen dat).
  conversiePerActie: { label: "conversies per conversieactie", kern: false, venster: true },
  campagnes: { label: "campagne-instellingen", kern: true, venster: false },
  zoekwoorden: { label: "zoekwoorden", kern: false, venster: true },
  impressieaandeel: { label: "vertoningsaandeel", kern: false, venster: true },
  netwerk: { label: "prestaties per netwerk", kern: false, venster: true },
  advertenties: { label: "advertenties", kern: false, venster: true },
  producten: { label: "productprestaties", kern: false, venster: true },
  assetgroepen: { label: "assetgroepen", kern: false, venster: true },
  zoektermen: { label: "zoektermen", kern: true, venster: true },
  uitsluitingen: { label: "uitsluitingszoekwoorden", kern: false, venster: false },
  campagneMaand: { label: "campagnecijfers per maand", kern: false, venster: true },
  geo: { label: "landen", kern: false, venster: true },
  pmaxNetwerk: { label: "PMax-netwerkverdeling", kern: false, venster: false },
  pmaxAssets: { label: "PMax-assets", kern: false, venster: false },
  pmaxPlaatsingen: { label: "PMax-plaatsingen", kern: false, venster: false },
  locatietargeting: { label: "locatietargeting (live)", kern: false, venster: false },
  urlUitbreiding: { label: "URL-uitbreiding (live)", kern: false, venster: false },
  // Uit ads_campaign_metadata, niet live (sinds 10 december 2026; het label zei tot 11 december nog "live").
  shoppingPrioriteit: { label: "Shopping-prioriteiten", kern: false, venster: false },
  targetingInstellingen: { label: "targetinginstellingen (live)", kern: false, venster: false },
  frequentie: { label: "frequentielimieten (live)", kern: false, venster: false },
};

/**
 * Op welke bronnen elk controlepunt rust. Een controlepunt zonder regel hier rust op niets dat kan
 * mislukken (de handmatige punten).
 */
export const BRONNEN_PER_PUNT: Record<number, readonly BronSleutel[]> = {
  9: ["conversieacties"],
  10: ["conversieacties", "accountMaand", "conversiePerActie"],
  11: ["campagnes"],
  12: ["impressieaandeel", "campagneMaand"],
  13: ["zoekwoorden"],
  14: ["zoekwoorden"],
  15: ["campagnes"],
  16: ["campagnes"],
  17: ["netwerk", "campagnes"],
  18: ["zoektermen", "uitsluitingen", "campagnes"],
  19: ["zoekwoorden"],
  20: ["advertenties"],
  21: ["campagnes"],
  22: ["urlUitbreiding", "campagnes"],
  23: ["campagnes"],
  24: ["campagnes"],
  25: ["pmaxAssets", "campagnes"],
  26: ["producten", "campagnes"],
  27: ["campagnes", "campagneMaand", "producten"],
  28: ["campagnes"],
  29: ["producten", "campagnes"],
  30: ["zoektermen", "uitsluitingen", "campagnes"],
  31: ["shoppingPrioriteit", "campagnes"],
  32: ["netwerk", "campagnes"],
  33: ["producten", "campagnes"],
  34: ["campagnes", "campagneMaand"],
  35: ["campagnes"],
  36: ["campagnes"],
  37: ["campagnes", "campagneMaand"],
  38: ["targetingInstellingen", "campagnes"],
  39: ["frequentie", "campagnes"],
  40: ["campagnes"],
  42: ["campagnes"],
  43: ["locatietargeting"],
  44: ["campagnes", "conversieacties"],
  45: ["geo"],
  46: ["pmaxNetwerk", "campagnes"],
  47: ["assetgroepen", "campagnes"],
  48: ["pmaxAssets", "campagnes"],
  49: ["pmaxPlaatsingen", "campagnes"],
  50: ["accountMaand"],
  51: ["campagnes"],
};

export function bronLabel(sleutel: BronSleutel): string {
  return BRONNEN[sleutel].label;
}

/** Status uit een Supabase-antwoord: fout is mislukt, nul rijen is leeg. */
export function statusUitAntwoord(res: { data: unknown; error: { message: string } | null }): { status: BronStatus; detail?: string } {
  if (res.error) return { status: "mislukt", detail: res.error.message };
  const rijen = Array.isArray(res.data) ? res.data.length : res.data ? 1 : 0;
  return { status: rijen > 0 ? "geladen" : "leeg" };
}

/** Status van een lijst uit een live-aanroep die gelukt is. */
export function statusUitLijst(lijst: readonly unknown[]): BronStatus {
  return lijst.length > 0 ? "geladen" : "leeg";
}

/** Een foutmelding kort genoeg voor een opmerking en een PDF-cel. */
export function korteFout(err: unknown): string {
  const tekst = err instanceof Error ? err.message : String(err);
  const eenRegel = tekst.replace(/\s+/g, " ").trim();
  return eenRegel.length > 140 ? `${eenRegel.slice(0, 137)}...` : eenRegel;
}

export type BronStatussen = Partial<Record<BronSleutel, BronInfo>>;

/** De bronnen van een punt die niet bruikbaar zijn (mislukt of niet opgehaald). */
export function onbruikbareBronnen(templateId: number, bronnen: BronStatussen): BronInfo[] {
  return (BRONNEN_PER_PUNT[templateId] ?? [])
    .map((s) => bronnen[s])
    .filter((b): b is BronInfo => !!b && (b.status === "mislukt" || b.status === "niet_opgehaald"));
}

/** "Niet beoordeeld (bron mislukt: conversieacties: Google Ads API error (429) ...)". */
export function bronFoutTekst(onbruikbaar: readonly BronInfo[]): string {
  const mislukt = onbruikbaar.filter((b) => b.status === "mislukt");
  const nietOpgehaald = onbruikbaar.filter((b) => b.status === "niet_opgehaald");
  const delen: string[] = [];
  if (mislukt.length > 0) {
    delen.push(`bron mislukt: ${mislukt.map((b) => (b.detail ? `${bronLabel(b.sleutel)} (${b.detail})` : bronLabel(b.sleutel))).join("; ")}`);
  }
  if (nietOpgehaald.length > 0) {
    delen.push(`bron niet opgehaald: ${nietOpgehaald.map((b) => (b.detail ? `${bronLabel(b.sleutel)} (${b.detail})` : bronLabel(b.sleutel))).join("; ")}`);
  }
  return `Niet beoordeeld (${delen.join("; ")}). Dit zegt niets over het account; draai de audit opnieuw als de bron weer beschikbaar is.`;
}

/** Rust dit punt op een maandtabel? Dan hoort het venster in de opmerking. */
export function puntGebruiktVenster(templateId: number): boolean {
  return (BRONNEN_PER_PUNT[templateId] ?? []).some((s) => BRONNEN[s].venster);
}

/** De kernbronnen die mislukt zijn: één is genoeg om de run onvolledig te maken. */
export function misluktKern(bronnen: BronStatussen): BronInfo[] {
  return Object.values(bronnen).filter((b): b is BronInfo => !!b && b.status === "mislukt" && BRONNEN[b.sleutel].kern);
}
