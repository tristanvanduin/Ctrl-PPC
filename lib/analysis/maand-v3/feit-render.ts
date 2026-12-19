// Het feitenblad op papier: de promptregel per feit, de selectie per stap, en het invullen van een
// verwijzing ({A12}) in de modeltekst. Zie feitenblad.ts voor wat er op het blad staat.
//
// ── WAAROM HET MODEL VERWIJST EN DE CODE INVULT ─────────────────────────────
//
// Een verwijzing wordt ingevuld met het getal ÉN het label van de vergelijking: "{C18}" wordt
// "-31,4% maand op maand". Het model kiest het label dus niet meer zelf, en dat was precies de fout
// van 8 december ("CPA 86,0% stijgt ten opzichte van voorgaande maand": 86,0% was de afstand tot het
// accountgemiddelde). Bedragen in de valuta van het account, via lib/format/bedrag.ts: bekend krijgt
// het eigen teken, onbekend geen teken.
//
// Een maand buiten de focusmaand staat er altijd met jaartal ("8.990,97 (november 2025)"), zodat de
// cijferpoort de periode kan lezen (lib/eval/cijfercontrole.ts, periodesIn).
//
// Een verwijzing naar een id dat niet op het blad staat, blijft letterlijk staan; de cijferpoort
// weigert dan de zin (onbekende_verwijzing). Niets wordt stil weggelaten.

import { formatBedrag } from "@/lib/format/bedrag";
import { maandPlus, type GetalSoort, type Metriek, type Niveau } from "@/lib/eval/cijfercontrole";
import {
  BASIS_AG_3M, BASIS_AG_TREND, BASIS_AANBEVOLEN_BUDGET, BASIS_BIEDSTRATEGIE, BASIS_DOEL, BASIS_HOOGSTE, BASIS_LAAGSTE, BASIS_MEDIAAN, BASIS_REEKS_HOOGSTE, BASIS_REEKS_LAAGSTE, BASIS_REEKS_MEDIAAN,
  METRIEK_LABEL, maandTekst, type BladFeit, type FeitenBlad, type Ranglijst,
} from "./feitenblad";
import { DIAGNOSE_BASES } from "./diagnose-feiten";
import { BASIS_ACTIE_IN_MAAND } from "./weekverdeling";

const NL = (decimalen: number) => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: decimalen, maximumFractionDigits: decimalen });

/** Hoeveel decimalen een feit krijgt als het geschreven wordt. */
export function decimalenVoor(soort: GetalSoort, metriek: Metriek, waarde: number): number {
  if (soort === "percentage") return 1;
  if (soort === "ratio" || metriek === "roas") return 2;
  if (soort === "bedrag") return 2;
  // Aantallen: conversies kunnen fracties zijn (toegeschreven), klikken en vertoningen niet.
  return Number.isInteger(Math.round(waarde * 100) / 100) ? 0 : 2;
}

const IS_METRIEKEN: ReadonlySet<Metriek> = new Set<Metriek>(["is", "is_budget", "is_rang"]);
/** "<10%" of ">90%" voor de grenswaarden van Google in een vertoningsaandeel (0,0999 en 0,9001); null anders. */
export function isGrens(f: Pick<BladFeit, "soort" | "metriek" | "relatie" | "waarde">): string | null {
  if (f.soort !== "percentage" || f.relatie !== "waarde" || !IS_METRIEKEN.has(f.metriek)) return null;
  if (Math.abs(f.waarde - 9.99) < 1e-6) return "<10%";
  if (Math.abs(f.waarde - 90.01) < 1e-6) return ">90%";
  return null;
}

/** Een getal zoals de lezer het ziet: NL-notatie, valuta via formatBedrag, een teken bij een verandering. */
export function schrijfGetal(f: Pick<BladFeit, "soort" | "metriek" | "relatie" | "waarde">, valuta: string | null, decimalen?: number): string {
  const d = decimalen ?? decimalenVoor(f.soort, f.metriek, f.waarde);
  if (f.soort === "bedrag") return formatBedrag(f.waarde, valuta, { decimalen: d });
  if (f.soort === "percentage") {
    // Google geeft "minder dan 10%" en "meer dan 90%" bij het vertoningsaandeel als 0,0999 en 0,9001: grenzen, geen
    // metingen. Als "10,0%" en "90,0%" lezen ze als een exacte waarde (jury maandrun 11 december 2026, punt i).
    const grens = isGrens(f);
    if (grens) return grens;
    const metTeken = f.relatie === "mom" || f.relatie === "yoy" || f.relatie === "vs_gemiddelde" || f.relatie === "verschil" || f.relatie === "doel";
    const teken = metTeken ? (f.waarde > 0 ? "+" : f.waarde < 0 ? "-" : "") : f.waarde < 0 ? "-" : "";
    return `${teken}${NL(d).format(Math.abs(f.waarde))}%`;
  }
  const tekst = NL(d).format(Math.abs(f.waarde));
  return `${f.waarde < 0 ? "-" : ""}${tekst}${f.metriek === "roas" ? "x" : ""}`;
}

const NIVEAU_LABEL: Record<Niveau, string> = {
  account: "account", campagnetype: "campagnetype", campagne: "campagne", advertentiegroep: "advertentiegroep", zoekterm: "zoekterm",
  zoekwoordtype: "matchtype", advertentie: "advertentie", apparaat: "apparaat", netwerk: "netwerk", doelgroep: "doelgroep", land: "land",
  regio: "regio", dag: "dag", product: "product", conversieactie: "conversieactie", week: "week",
  plaatsing: "plaatsing", asset: "RSA-asset",
};

export function periodeLabel(periode: string, focus: string): string {
  const bereik = /^(\d{4}-\d{2})\.\.(\d{4}-\d{2})$/.exec(periode);
  if (bereik) {
    const maanden = (Number(bereik[2].slice(0, 4)) - Number(bereik[1].slice(0, 4))) * 12 + Number(bereik[2].slice(5)) - Number(bereik[1].slice(5)) + 1;
    return bereik[2] === focus ? `${maanden} maanden t/m ${maandTekst(focus)}` : `${maandTekst(bereik[1])} t/m ${maandTekst(bereik[2])}`;
  }
  if (/^\d{4}-\d{2}$/.test(periode)) return maandTekst(periode);
  return periode.replace("..", " t/m ");
}

function basisTekst(f: BladFeit): string {
  const b = f.basis ?? "";
  if (b === "account") return "het accountgemiddelde";
  if (b === BASIS_MEDIAAN) return "de mediaan van 12 maanden";
  if (b === BASIS_DOEL) return "het ingestelde doel";
  if (b.startsWith("campagne ")) return `het gemiddelde van campagne ${b.slice("campagne ".length)}`;
  if (b.startsWith("gemiddelde ")) return `het gemiddelde per ${b.slice("gemiddelde ".length)}`;
  if (b.startsWith("alle ")) return `het gemiddelde van ${b}`;
  return b;
}

/** Het label van de vergelijking, uit de relatie van het feit; nooit uit het model. */
export function vergelijkingLabel(f: BladFeit, focus: string): string {
  // Een feit van de diagnoselaag draagt zijn eigen omschrijving (diagnose-feiten.ts).
  if (f.basis && DIAGNOSE_BASES.has(f.basis)) {
    const periode = f.periode === focus ? "" : `, ${periodeLabel(f.periode, focus)}`;
    return `(${f.basis}${periode})`;
  }
  switch (f.relatie) {
    case "mom": return "maand op maand";
    case "yoy": return "jaar op jaar";
    // "tegen", niet "t.o.v.": cijfercontrole knipt zijn venster bij ". " en zag dan het label niet.
    case "vs_gemiddelde": return `tegen ${basisTekst(f)}`;
    case "verschil": return f.basis === BASIS_AG_TREND ? "tegen de 3 maanden ervoor" : `tegenover ${f.basis ?? "het andere segment"}`;
    case "aandeel":
      if (f.metriek === "kosten") return `van de kosten van ${f.basis === "account" ? "het account" : f.basis ?? "het totaal"}`;
      return `aandeel van ${f.basis === "account" ? "het account" : f.basis ?? "het totaal"}`;
    case "doel": return "tegen het ingestelde doel";
    case "waarde": {
      if (f.basis === BASIS_LAAGSTE) return "(laagste maand van de 12)";
      if (f.basis === BASIS_HOOGSTE) return "(hoogste maand van de 12)";
      if (f.basis === BASIS_MEDIAAN) return "(mediaan van 12 maanden)";
      if (f.basis === BASIS_DOEL) return "(ingesteld doel)";
      if (f.basis === BASIS_BIEDSTRATEGIE) return f.metriek === "budget" ? "(dagbudget van vandaag)" : "(doel van de biedstrategie, vandaag)";
      if (f.basis === BASIS_AANBEVOLEN_BUDGET) return "(aanbevolen dagbudget van Google, een aanbeveling, vandaag)";
      if (f.basis === BASIS_AG_3M) return "(gemiddeld per maand over 3 maanden)";
      if (f.basis === BASIS_REEKS_LAAGSTE) return "(laagste van de 12 maanden ervoor)";
      if (f.basis === BASIS_REEKS_HOOGSTE) return "(hoogste van de 12 maanden ervoor)";
      if (f.basis === BASIS_REEKS_MEDIAAN) return "(mediaan van de 12 maanden ervoor)";
      if (f.periode === focus) return "";
      // Een som tot en met de focusmaand: "over 3 maanden"; de cijferpoort leest dat als dat venster.
      const bereik = /^(\d{4}-\d{2})\.\.(\d{4}-\d{2})$/.exec(f.periode);
      if (bereik && bereik[2] === focus) return `(over ${periodeLabel(f.periode, focus).replace(/ t\/m .*/, "")})`;
      return `(${periodeLabel(f.periode, focus)})`;
    }
  }
}

/** Een feit ingevuld in lopende tekst: "vol" met label, "waarde" alleen het getal. */
export function renderFeit(f: BladFeit, blad: Pick<FeitenBlad, "valuta" | "focusMaand">, vorm: "vol" | "waarde" = "vol"): string {
  const getal = schrijfGetal(f, blad.valuta);
  if (vorm === "waarde") return getal;
  const label = vergelijkingLabel(f, blad.focusMaand);
  return label ? `${getal} ${label}` : getal;
}

/** De regel voor de prompt: id, wat, van wie, wanneer, waartegen, en het getal. */
export function feitRegel(f: BladFeit, blad: Pick<FeitenBlad, "valuta" | "focusMaand"> & Partial<Pick<FeitenBlad, "spreiding" | "afgekapt">>): string {
  const wie = f.niveau === "account" ? "account" : `${NIVEAU_LABEL[f.niveau]} "${f.naam}"${f.campagne ? ` (in "${f.campagne}")` : ""}`;
  const wanneer = periodeLabel(f.periode, blad.focusMaand);
  const vergelijking = f.relatie === "waarde" ? (f.basis && f.basis !== "som van 12 maanden" ? ` ${vergelijkingLabel(f, blad.focusMaand)}` : "")
    : f.relatie === "mom" ? ` t.o.v. ${maandTekst(maandPlus(f.periode, -1))} (maand op maand)`
      : f.relatie === "yoy" ? ` t.o.v. ${maandTekst(maandPlus(f.periode, -12))} (jaar op jaar)`
        : ` ${vergelijkingLabel(f, blad.focusMaand)}`;
  // De maand van de laagste en de hoogste waarde staat alleen in de prompt, niet in de ingevulde tekst:
  // daar zou de poort "december 2025" lezen als de periode van een getal over twaalf maanden.
  const sp = blad.spreiding?.find((x) => x.laagsteId === f.id || x.hoogsteId === f.id);
  const maand = sp ? ` (in ${maandTekst(sp.laagsteId === f.id ? sp.laagsteMaand : sp.hoogsteMaand)}; plaats van ${maandTekst(blad.focusMaand)}: {${sp.plaatsId}})` : "";
  const afgekapt = f.status === "afgekapt" ? ` [afgekapt: ${blad.afgekapt?.[f.niveau]?.bron ?? "bron"} niet volledig geladen]` : "";
  return `{${f.id}} ${METRIEK_LABEL[f.metriek]} · ${wie} · ${wanneer}${vergelijking}: ${schrijfGetal(f, blad.valuta)}${maand}${afgekapt}`;
}

export function ranglijstRegel(l: Ranglijst, blad: Pick<FeitenBlad, "valuta" | "focusMaand">, max = 10): string {
  const soort: GetalSoort = l.metriek === "roas" ? "ratio" : l.metriek === "conversies" ? "aantal" : "bedrag";
  const leden = l.leden.slice(0, max).map((lid, i) => `${i + 1}. "${lid.naam}"${lid.campagne ? ` (in "${lid.campagne}")` : ""} ${schrijfGetal({ soort, metriek: l.metriek, relatie: "waarde", waarde: lid.waarde }, blad.valuta)}`);
  return `{${l.id}} ${l.titel}, ${maandTekst(l.periode)} (${l.leden.length} in totaal): ${leden.join("; ")}`;
}

// ── Verwijzingen invullen ───────────────────────────────────────────────────

/** {A12}, {C7:waarde}, {P1}, {L3}, {B1}. */
export const VERWIJZING = /\{([A-Z]{1,3}\d+)(?::(waarde))?\}/g;

export interface IngevuldeTekst {
  tekst: string;
  /** Ids waarnaar verwezen werd maar die niet op het blad staan; de token blijft staan. */
  onbekend: string[];
}

export function vulVerwijzingenIn(tekst: string, blad: FeitenBlad, opties: { json?: boolean } = {}): IngevuldeTekst {
  const onbekend: string[] = [];
  // Binnen een JSON-string: een campagnenaam met een aanhalingsteken mag de uitvoer niet breken.
  const veilig = (t: string) => (opties.json ? t.replace(/\\/g, "\\\\").replace(/"/g, '\\"') : t);
  const uit = tekst.replace(VERWIJZING, (heel, id: string, vorm?: string) => {
    const periode = blad.periodes.find((p) => p.id === id);
    if (periode) return veilig(periode.tekst);
    const lijst = blad.lijsten.find((l) => l.id === id);
    if (lijst) return veilig(`de ranglijst ${lijst.titel} (${maandTekst(lijst.periode)})`);
    const bron = blad.bronnen.find((b) => b.id === id);
    if (bron) return veilig(bron.status === "afgekapt" ? `(${bron.bron} is niet volledig geladen)`
      : bron.status === "stand" ? `(${bron.tekst.split(":")[0]}: ${bron.standVan ? `stand van ${bron.standVan}` : "stand onbekend"})`
      : "(de brondata is niet consistent)");
    // Een diagnose (blok B2) wordt zijn label (zonder getallen); een wijziging zijn omschrijving.
    const diagnose = blad.diagnoses?.find((d) => d.id === id);
    if (diagnose) return veilig(`(diagnose: ${diagnose.label})`);
    const wijziging = blad.wijzigingen?.find((w) => w.id === id);
    // Jury maandrun 17 december 2026, verbeterpunt 6: een wijziging draagt nu haar oude en nieuwe waarde ("budget van
    // US$ 80 naar US$ 120 per dag (+50%)"); de code schreef die, dus de cijferpoort laat ze zo door.
    if (wijziging) { blad.ingevuld.set(wijziging.tekst, wijziging.id); return veilig(wijziging.tekst); }
    // Een klantfeit (KF1..) wordt zijn zin, zonder getallen (lib/memory/klantfeiten.ts, klantfeitTekst).
    const klantfeit = blad.klantfeiten?.find((k) => k.bladId === id);
    if (klantfeit) return veilig(`(klantfeit: ${klantfeit.tekst})`);
    const f = blad.perId.get(id);
    if (!f) { onbekend.push(id); return heel; }
    const ingevuld = renderFeit(f, blad, vorm === "waarde" ? "waarde" : "vol");
    // Onthouden wat de code schreef: de poort laat een getal zonder eigen context alleen zo door.
    blad.ingevuld.set(ingevuld, f.id);
    return veilig(ingevuld);
  });
  return { tekst: uit, onbekend };
}

/**
 * Vult de verwijzingen in de ruwe modeluitvoer in, VOOR het parsen: elke controle daarna (de
 * stapvalidatie, de claimtoets, de cijferpoort) ziet het getal met zijn label.
 */
export function vulVerwijzingenInUitvoer(ruw: string, blad: FeitenBlad): string {
  return vulVerwijzingenIn(ruw, blad, { json: true }).tekst;
}

// ── Wat elke stap krijgt ────────────────────────────────────────────────────

type Thema = "account" | "types" | "campagnes" | "is" | "zoektermen" | "matchtypes" | "apparaten" | "netwerk" | "dagen" | "doelgroepen" | "landen" | "regios" | "producten" | "lijsten" | "weken";

/** Per stap van de maandroute de thema's die hij krijgt. Stap 13 (de synthese) krijgt het overzicht. */
export const THEMAS_PER_STAP: Record<number, Thema[]> = {
  1: ["account", "types", "campagnes", "lijsten", "weken"],
  6: ["account", "types", "campagnes", "producten"],
  7: ["account", "campagnes", "is", "zoektermen", "matchtypes", "lijsten"],
  8: ["account", "campagnes"],
  9: ["account", "doelgroepen", "landen", "regios", "campagnes"],
  10: ["account", "apparaten"],
  12: ["account", "netwerk", "dagen"],
  13: ["account", "types", "campagnes", "lijsten", "weken"],
};

/** Hooguit zoveel feitregels per stap (~25 tokens per regel: ~3.000 tokens). */
export const MAX_FEITREGELS_PER_STAP = 120;
/** Zoveel campagnes (de duurste in de focusmaand) krijgen hun eigen regels. */
export const MAX_CAMPAGNES_IN_BLAD = 12;

const KERN_METRIEKEN: Metriek[] = ["kosten", "conversies", "waarde", "cpa", "roas", "aov"];

export function feitenVoorStap(blad: FeitenBlad, stap: number, verplicht: readonly string[] = []): { feiten: BladFeit[]; lijsten: Ranglijst[] } {
  const themas = THEMAS_PER_STAP[stap] ?? ["account"];
  const focus = blad.focusMaand;
  // Per thema een eigen lijst; het maximum wordt daarna eerlijk verdeeld (om en om), zodat het laatste
  // thema van een stap niet wegvalt achter een lang accountblok.
  const perThema: BladFeit[][] = [];
  let gekozen: BladFeit[] = [];
  const gezien = new Set<string>();
  const voeg = (lijst: BladFeit[]) => { for (const f of lijst) if (!gezien.has(f.id)) { gezien.add(f.id); gekozen.push(f); } };
  // Producten staan alleen per campagne in de bron; de rest heeft ook een rij zonder campagne.
  const zonderCampagne = (f: BladFeit) => !f.campagne || f.niveau === "product";
  const vanNiveau = (niveau: Niveau, naam?: string) => blad.feiten.filter((f) => f.niveau === niveau && (naam === undefined || f.naam === naam) && zonderCampagne(f));
  const opKosten = (niveau: Niveau, max: number) => [...new Set(blad.feiten
    .filter((f) => f.niveau === niveau && zonderCampagne(f) && f.periode === focus && f.metriek === "kosten" && f.relatie === "waarde")
    .sort((a, b) => b.waarde - a.waarde).map((f) => f.naam))].slice(0, max);

  for (const thema of themas) {
    gekozen = [];
    perThema.push(gekozen);
    if (thema === "account") {
      const a = vanNiveau("account");
      // Zonder de feiten van de diagnoselaag (de afgeleide CPA-band, de marge): die gaan alleen mee als bewijs van
      // een diagnose die ze gebruikt; een band uit de terugval mag bij een rode meting niet als kerncijfer in de prompt.
      voeg(a.filter((f) => f.periode === focus && f.relatie === "waarde" && !(f.basis && DIAGNOSE_BASES.has(f.basis)) && [...KERN_METRIEKEN, "klikken", "vertoningen", "cvr", "cpc"].includes(f.metriek)));
      voeg(a.filter((f) => f.periode === focus && (f.relatie === "mom" || f.relatie === "yoy") && [...KERN_METRIEKEN, "klikken", "cvr", "cpc"].includes(f.metriek)));
      // De spreiding en de som over twaalf maanden.
      const ids = new Set(blad.spreiding.flatMap((sp) => [sp.laagsteId, sp.mediaanId, sp.hoogsteId, sp.afstandId].filter((x): x is string => !!x)));
      voeg(a.filter((f) => ids.has(f.id) || f.basis === "som van 12 maanden" && ["kosten", "waarde", "conversies", "roas", "cpa"].includes(f.metriek)));
      // De vorige maand en dezelfde maand vorig jaar, als waarde (voor "van X naar Y").
      voeg(a.filter((f) => (f.periode === blad.vorigeMaand || f.periode === blad.jaarEerder) && f.relatie === "waarde" && KERN_METRIEKEN.includes(f.metriek)));
      // De ingestelde doelen en de afstand ertoe.
      voeg(a.filter((f) => f.basis === BASIS_DOEL));
    } else if (thema === "types") {
      voeg(blad.feiten.filter((f) => f.niveau === "campagnetype" && f.periode === focus
        && ((f.relatie === "waarde" && KERN_METRIEKEN.includes(f.metriek)) || ((f.relatie === "mom" || f.relatie === "yoy") && ["kosten", "conversies", "waarde", "cpa", "roas"].includes(f.metriek))
          || (f.relatie === "aandeel" && f.basis === "account" && f.metriek === "kosten"))));
    } else if (thema === "campagnes") {
      for (const naam of opKosten("campagne", MAX_CAMPAGNES_IN_BLAD)) {
        voeg(blad.feiten.filter((f) => f.niveau === "campagne" && f.naam === naam && f.periode === focus && (
          (f.relatie === "waarde" && KERN_METRIEKEN.includes(f.metriek))
          || (f.relatie === "mom" && ["kosten", "conversies", "cpa", "roas"].includes(f.metriek))
          || (f.relatie === "yoy" && ["kosten", "conversies"].includes(f.metriek))
          || (f.relatie === "vs_gemiddelde" && f.basis === "account" && ["cpa", "roas"].includes(f.metriek))
          || (f.relatie === "aandeel" && f.basis === "account" && f.metriek === "kosten"))));
      }
    } else if (thema === "is") {
      voeg(blad.feiten.filter((f) => f.niveau === "campagne" && f.periode === focus && ["is", "is_budget", "is_rang"].includes(f.metriek) && (f.relatie === "waarde" || f.relatie === "mom")));
    } else if (thema === "zoektermen") {
      const zonder = blad.lijsten.find((l) => l.niveau === "zoekterm" && l.zonderConversies);
      for (const lid of zonder?.leden.slice(0, 15) ?? []) {
        voeg(blad.feiten.filter((f) => f.niveau === "zoekterm" && f.naam === lid.naam && f.periode === focus && f.metriek === "kosten" && f.relatie === "waarde"));
      }
    } else if (thema === "matchtypes") {
      voeg(blad.feiten.filter((f) => f.niveau === "zoekwoordtype" && f.periode === focus && ["kosten", "klikken", "vertoningen", "conversies", "cpa", "ctr", "cpc"].includes(f.metriek)
        && (f.relatie === "waarde" || f.relatie === "verschil" || f.relatie === "mom")));
    } else if (thema === "weken") {
      // Alle weekfeiten (hooguit vijf weken, elk een handvol): de weekverdeling van stap 1 verwijst ernaar.
      voeg(blad.feiten.filter((f) => f.niveau === "week" || (f.niveau === "conversieactie" && f.basis === BASIS_ACTIE_IN_MAAND)));
    } else if (thema === "apparaten" || thema === "netwerk" || thema === "doelgroepen" || thema === "landen" || thema === "regios" || thema === "dagen" || thema === "producten") {
      const niveau: Niveau = thema === "apparaten" ? "apparaat" : thema === "netwerk" ? "netwerk" : thema === "doelgroepen" ? "doelgroep" : thema === "landen" ? "land" : thema === "regios" ? "regio" : thema === "producten" ? "product" : "dag";
      const namen = niveau === "dag" ? [...new Set(vanNiveau("dag").map((f) => f.naam))] : opKosten(niveau, 8);
      for (const naam of namen) {
        voeg(blad.feiten.filter((f) => f.niveau === niveau && f.naam === naam && zonderCampagne(f) && (niveau === "dag" || f.periode === focus) && (
          (f.relatie === "waarde" && ["kosten", "conversies", "waarde", "cpa", "roas", "cvr"].includes(f.metriek))
          || (f.relatie === "mom" && ["kosten", "conversies", "cpa"].includes(f.metriek))
          || (f.relatie === "aandeel" && f.basis === "account" && f.metriek === "kosten"))));
      }
    }
  }
  const lijsten = themas.includes("lijsten") ? blad.lijsten.filter((l) => THEMAS_PER_STAP[stap]?.includes("zoektermen") || l.niveau !== "zoekterm" || l.zonderConversies) : [];
  const genomen = perThema.map(() => 0);
  let totaal = 0;
  for (let ronde = 0; totaal < MAX_FEITREGELS_PER_STAP; ronde++) {
    let erbij = 0;
    perThema.forEach((lijst, i) => {
      if (totaal < MAX_FEITREGELS_PER_STAP && ronde < lijst.length) { genomen[i] += 1; totaal += 1; erbij += 1; }
    });
    if (erbij === 0) break;
  }
  // Het bewijs van de diagnoses die de stap krijgt, gaat altijd mee, vóór het maximum (review R9):
  // anders verwijst het model naar een id dat het niet heeft, of weigert de poort een juiste zin.
  const vast = verplicht.map((id) => blad.perId.get(id)).filter((f): f is BladFeit => !!f);
  const vastIds = new Set(vast.map((f) => f.id));
  const rest = perThema.flatMap((lijst, i) => lijst.slice(0, genomen[i])).filter((f) => !vastIds.has(f.id));
  const vastLijsten = blad.lijsten.filter((l) => verplicht.includes(l.id) && !lijsten.includes(l));
  return { feiten: [...vast, ...rest.slice(0, Math.max(0, MAX_FEITREGELS_PER_STAP - vast.length))], lijsten: [...lijsten, ...vastLijsten] };
}

/** De feitregels van een stap, met de periodes en de ranglijsten; leeg als het blad leeg is. */
export function feitregelsVoorStap(blad: FeitenBlad, stap: number, verplicht: readonly string[] = []): string[] {
  const { feiten, lijsten } = feitenVoorStap(blad, stap, verplicht);
  if (feiten.length === 0) return [];
  // De wijzigingsfeiten gaan altijd mee, niet alleen als bewijs van een diagnose (jury maandrun 18 december 2026, punt 8):
  // het zijn er hooguit WIJZIGINGSFEITEN_MAX, en een stap die een budgetstap of pauze niet kende, noemde haar zonder bedrag
  // of schreef het bedrag over uit D10 (de cijferpoort laat die letterlijke tekst nu staan). `verplicht` blijft de volgorde.
  const wijzigingen = [...(blad.wijzigingen ?? [])].sort((a, b) => Number(verplicht.includes(b.id)) - Number(verplicht.includes(a.id)));
  return [
    ...blad.periodes.map((p) => `{${p.id}} ${p.tekst}`),
    ...blad.bronnen.map((b) => `{${b.id}} ${b.tekst}`),
    ...wijzigingen.map((w) => `{${w.id}} ${w.tekst}`),
    // De klantfeiten gaan altijd mee: het zijn er weinig, en een afspraak die een stap niet kent, wordt geschonden.
    ...(blad.klantfeiten ?? []).map((k) => `{${k.bladId}} klantfeit: ${k.tekst}`),
    ...feiten.map((f) => feitRegel(f, blad)),
    ...lijsten.map((l) => ranglijstRegel(l, blad)),
  ];
}
