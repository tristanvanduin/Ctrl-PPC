// De CIJFERPOORT van de maandanalyse (blok B1): elk getal in de modeltekst tegen het feitenblad.
//
// ── WAT HIJ WEIGERT (regel-ids) ─────────────────────────────────────────────
//
//   getal_buiten_blad     een getal dat niet op het blad staat (feitenblad.ts: het register van
//                         lib/eval/cijfercontrole.ts, uit de rijen die de route het model gaf).
//                         8 december: "accountgemiddelde van 361,82" (de account-CPA was 356,84),
//                         "27,48 spend" voor een campagne van 1.001,71, "ROAS -95,82%" (exact -95,68).
//   label_mismatch        de waarde bestaat, maar als een ander soort getal: "CPA 86,0% stijgt
//                         t.o.v. voorgaande maand" (86,0% was de afstand tot het accountgemiddelde;
//                         maand op maand daalde de CPA 31,4%), "31,4% minder dan het accountgemiddelde".
//   richting_mismatch     het woord zegt omhoog, het feit zegt omlaag (of andersom). Ook bij een
//                         niveau: "IS verder gedaald naar 14,98%" terwijl hij van 10,95% STEEG.
//   onbekende_verwijzing  {X99}: een id dat niet op het blad staat.
//   rangorde_onjuist      "de duurste zoekterm zonder conversies is X" terwijl X op plaats 6 staat.
//   valutateken           een ander valutateken dan dat van het account ("€28.758,10" of "28.758,10
//                         euro" op een USD-account), of een teken bij een onbekende valuta. Hersteld
//                         met het teken van lib/format/bedrag.ts (jury d, ontwerp 6.1).
//
// ── HOE STRENG (review B1) ──────────────────────────────────────────────────
//
//   - Een getal bij een genoemde entiteit dat bij een ANDERE entiteit hoort ("De CPA van Beta was
//     356,84": dat is de account-CPA) is een label_mismatch, ook zonder kerntreffer.
//   - Een TOTAAL van het account (kosten, klikken, vertoningen, conversies, waarde) bij een genoemde campagne wordt
//     niet hersteld maar geweigerd: de rest van de zin ging over het account. En bij een object dat het blad niet
//     kent (advertentie, product) telt een getal zonder eigen entiteit niet als accountcijfer: gelijk aan een
//     accountcijfer is weigeren (jury maandrun 11 december 2026, fout c).
//   - Een richting in de tijd ("steeg", "daalde") bij een afstand tot het gemiddelde, een verschil
//     tussen segmenten of een afstand tot het doel is een label_mismatch, ook als het labelwoord
//     ontbreekt: "De CPA van Alfa steeg 86,0%" (86,0% is de afstand tot het accountgemiddelde).
//   - Een getal zonder genoemde entiteit mag alleen een accountfeit zijn ("De kosten stegen X% maand
//     op maand" gaat over het account, niet over een van de honderden campagnes en groepen), en een
//     getal zonder entiteit en zonder metriek ("Dat is een stijging van 34,5%") gaat alleen door als
//     de code het zelf heeft ingevuld (een verwijzing). Op het blad van 8 december ging anders 72%
//     van de willekeurige percentages door.
//   - Een feit uit een afgekapte bron (feitenblad.ts) wordt niet hersteld en niet geweigerd: wat
//     waar is, weet de code dan niet.
//
// ── WAT ER DAN GEBEURT (besluit eigenaar) ───────────────────────────────────
//
// Per ZIN. Eerst herstellen op basis van het blad, zonder model: noemt de zin precies één entiteit,
// één metriek, één soort vergelijking en één periode, en staat daar precies één feit voor, dan komt
// dat getal erin (in de schrijfwijze van het origineel) en wordt het richtingswoord omgedraaid als
// het teken het tegenspreekt. Lukt dat niet, dan valt alleen die zin weg. Is daarmee de kern weg
// (de synthese of alle acties, zie beoordeelKern), dan wordt er niet geleverd: de route laat de
// kwaliteitspoort blokkeren en meldt het aan de platformbeheerder.
//
// Geen nieuwe modelaanroep: het herstel is code. Een zin die de code niet kan herstellen, verdwijnt;
// liever een kortere analyse dan een fout getal.
//
// ── WAT HIJ BEWUST NIET TOETST ──────────────────────────────────────────────
//
//   - Een voorgestelde ingreep ("verlaag het bod met 30%", "budget naar 150"): geen bewering over de
//     data (cijfercontrole: voorstel). De actiepoort (lib/analysis/actiepoort.ts) gaat daarover.
//   - Een drempel ("meer dan 20% budgetverlies", "minimaal 30 conversies"): een grens, geen meting.
//   - Een getal zonder valutateken, procentteken, metriekwoord of telwoord ("28.758,10" kaal): dat
//     leest cijfercontrole niet. Het blad schrijft bedragen met het teken van de valuta.
//   - Het label raadt hij uit de woorden rond het getal (cijfercontrole.ts, "Wat deze controle niet
//     kan"); een regel die een entiteit noemt, laat elk getal op die regel bij die entiteit toe.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__cijferpoort_test.ts met de fouten van de
// run van 8 december (nep-data die het patroon naspeelt).

import {
  controleerCijfers, entiteitenOpRegel, toetsGetal,
  type AnalyseGetal, type Feit, type Feitenregister, type GetalSoort, type GetoetstGetal, type Metriek, type Niveau, type Relatie,
} from "@/lib/eval/cijfercontrole";
import { leesGetal } from "@/lib/analysis/brondata-toets";
import type { ParsedStepOutput } from "@/lib/analysis/monthly-structured";
import type { Finding } from "@/lib/schema/analysis-schema";
import { BEDRAGTEKEN_BRON, BEDRAGWOORD_NA_BRON, formatBedrag, normaliseerValuta, valutaTeken } from "@/lib/format/bedrag";
import { plaatsIn, zoekFeiten, type BladFeit, type FeitenBlad } from "./feitenblad";
import { GOOGLE_KLANT_ID_BRON } from "@/lib/tenancy/google-klant-id";

/**
 * Een verwijzing die na het invullen nog in de tekst staat: een onbekend id ({A99999}) of een vorm
 * die de code niet kent ({A12:kort}). Breder dan VERWIJZING van feit-render.ts, juist om die te vangen.
 */
const RESTVERWIJZING = /\{([A-Z]{1,3}\d+)(?::[A-Za-z]+)?\}/g;

export type PoortRegel = "getal_buiten_blad" | "label_mismatch" | "richting_mismatch" | "onbekende_verwijzing" | "rangorde_onjuist" | "valutateken";

export interface PoortFout {
  regel: PoortRegel;
  /** Het getal of de verwijzing zoals het in de tekst stond. */
  getal: string | null;
  uitleg: string;
  feitId?: string;
  /**
   * Bij getal_buiten_blad: het getal staat wel in de eigen rijen van de stap (de bron), met dezelfde soort (een kolom of
   * woord met een metriek van het getal), maar niet met het hele label van de zin. Telt mee voor de poortfout (poortfoutVan).
   */
  inBron?: boolean;
}

export interface ZinUitslag {
  zin: string;
  uitkomst: "goed" | "hersteld" | "weg";
  nieuw?: string;
  fouten: PoortFout[];
}

export interface TekstUitslag {
  tekst: string;
  zinnen: ZinUitslag[];
  /** Getallen die niet op het blad staan maar wel in de eigen rijen van de stap (bron), bij een naam uit de zin. */
  uitBron?: number;
}

// ── Zinnen ──────────────────────────────────────────────────────────────────

const AFKORTING = /(?:^|[\s(])(?:t\.o\.v|o\.a|bijv|bv|ca|incl|excl|vs|nr|d\.w\.z|e\.d|m\.b\.t|i\.p\.v|resp|gem|mln|mrd|jan|feb|mrt|apr|jun|jul|aug|sep|sept|okt|nov|dec|n\.v\.t|a\.d\.h\.v|[a-z])$/i;
const ZINSBEGIN = /[A-Z0-9"'“‘(\[\-•*€${À-Ý]/;

/** De zinnen van een tekst als [start, eind); alles ertussen is scheiding (spaties, regeleinden). */
export function splitsZinnen(tekst: string): Array<[number, number]> {
  const uit: Array<[number, number]> = [];
  let start = 0;
  const sluit = (eind: number) => {
    let a = start, b = eind;
    while (a < b && /\s/.test(tekst[a])) a++;
    while (b > a && /\s/.test(tekst[b - 1])) b--;
    if (b > a) uit.push([a, b]);
  };
  for (let i = 0; i < tekst.length; i++) {
    const c = tekst[i];
    if (c === "\n") { sluit(i); start = i + 1; continue; }
    if (c !== "." && c !== "!" && c !== "?") continue;
    let j = i + 1;
    while (j < tekst.length && (tekst[j] === " " || tekst[j] === "\t")) j++;
    if (j === i + 1 || j >= tekst.length || !ZINSBEGIN.test(tekst[j])) continue;
    if (c === "." && AFKORTING.test(tekst.slice(Math.max(0, i - 12), i))) continue;
    sluit(i + 1);
    start = i + 1;
  }
  sluit(tekst.length);
  return uit;
}

// ── Richtingswoorden ────────────────────────────────────────────────────────

const PAREN: Array<[string, string]> = [
  ["stijgt", "daalt"], ["steeg", "daalde"], ["stegen", "daalden"], ["gestegen", "gedaald"], ["stijging", "daling"],
  ["stijgende", "dalende"], ["hoger", "lager"], ["toename", "afname"], ["toegenomen", "afgenomen"], ["meer", "minder"],
  ["groei", "krimp"], ["groeide", "kromp"], ["gegroeid", "gekrompen"], ["omhoog", "omlaag"], ["duurder", "goedkoper"],
  ["opgelopen", "teruggelopen"], ["boven", "onder"], ["bovengemiddeld", "ondergemiddeld"], ["increase", "decrease"],
  ["higher", "lower"],
];
const RICHTING = new Map<string, { teken: 1 | -1; tegendeel: string }>();
for (const [op, neer] of PAREN) {
  RICHTING.set(op, { teken: 1, tegendeel: neer });
  RICHTING.set(neer, { teken: -1, tegendeel: op });
}
const RICHTINGSWOORD = new RegExp(`\\b(?:${[...RICHTING.keys()].sort((a, b) => b.length - a.length).join("|")})\\b`, "gi");

interface Woord { start: number; eind: number; woord: string; teken: 1 | -1 }

/** Het richtingswoord het dichtst bij een getal, binnen het eigen zinsdeel. */
function richtingswoordBij(zin: string, start: number, eind: number): Woord | null {
  const van = Math.max(0, start - 30);
  const tot = Math.min(zin.length, eind + 35);
  let beste: Woord | null = null;
  let afstand = Infinity;
  for (const m of zin.slice(van, tot).matchAll(RICHTINGSWOORD)) {
    const a = van + (m.index ?? 0);
    const b = a + m[0].length;
    // Niet over een zinsdeel heen: een komma of puntkomma ertussen telt als grens.
    const tussen = a >= eind ? zin.slice(eind, a) : zin.slice(b, start);
    if (/[;,]|\s[-–]\s/.test(tussen)) continue;
    const d = a >= eind ? a - eind : start - b;
    if (d < afstand) {
      afstand = d;
      beste = { start: a, eind: b, woord: m[0], teken: RICHTING.get(m[0].toLowerCase())!.teken };
    }
  }
  return beste;
}

function draaiWoord(woord: string): string {
  const t = RICHTING.get(woord.toLowerCase())!.tegendeel;
  return woord[0] === woord[0].toUpperCase() ? t[0].toUpperCase() + t.slice(1) : t;
}

// ── Drempels en niveaus ─────────────────────────────────────────────────────

// Een voorgestelde ingreep die cijfercontrole niet als voorstel herkent ("verlaag het bod op mobiel
// met 30%", "zet het doel-ROAS op 3,5"): het werkwoord van de ingreep eerder in het zinsdeel.
const INGREEP_VOOR = /\b(?:verlaag|verhoog|verschuif|verplaats|herverdeel|zet|pas|breng|beperk|schaal|stel)\w*\b(?:[^.;:]{0,60}\b(?:met|naar|op|tot|van)|(?:\s+\S+){0,2})\s*[-+]?\s*(?:€|US\$|\$)?\s*$/i;
const DREMPEL_VOOR = /(?:\b(?:meer|minder|hoger|lager|groter|kleiner)\s+dan|\bboven|\bonder|\bminimaal|\bmaximaal|\bminstens|\bten\s+minste|\btenminste|\bhooguit|\bvanaf|\bdrempel(?:\s+van)?|\bgrens(?:\s+van)?|[<>≤≥])\s*(?:de\s+|een\s+|het\s+)?$/i;
// "verder gedaald naar 14,98%", "steeg van 0,55% naar 0,79%": een niveau met een richting ervoor.
const NIVEAU_RICHTING = /\b(gestegen|gedaald|gezakt|opgelopen|teruggelopen|toegenomen|afgenomen|gegroeid|gekrompen|steeg|daalde|zakte|stijgt|daalt|zakt)\s+(?:\S+\s+){0,3}?(?:naar|tot)\s*\S{0,4}$/i;
const NIVEAU_TEKEN: Record<string, 1 | -1> = {
  gestegen: 1, opgelopen: 1, toegenomen: 1, gegroeid: 1, steeg: 1, stijgt: 1,
  gedaald: -1, gezakt: -1, teruggelopen: -1, afgenomen: -1, gekrompen: -1, daalde: -1, zakte: -1, daalt: -1, zakt: -1,
};
const NIVEAU_TEGENDEEL: Record<string, string> = {
  gestegen: "gedaald", gedaald: "gestegen", gezakt: "gestegen", opgelopen: "teruggelopen", teruggelopen: "opgelopen",
  toegenomen: "afgenomen", afgenomen: "toegenomen", gegroeid: "gekrompen", gekrompen: "gegroeid",
  steeg: "daalde", daalde: "steeg", zakte: "steeg", stijgt: "daalt", daalt: "stijgt", zakt: "stijgt",
};

// ── Rangorde ────────────────────────────────────────────────────────────────

const SUPERLATIEF = /\b(hoogste|grootste|duurste|meeste)\s+(?:\S+\s+){0,3}?(kostenpost|verliespost|kosten|spend|uitgaven|zoektermen|zoekterm|termen|term|campagnes|campagne|advertentiegroepen|advertentiegroep|conversies|omzet|conversiewaarde|waarde|cpa|roas)\b/i;
const ZONDER_CONVERSIES = /zonder (?:een enkele |één |enige )?conversie|non-?convert|\b0 conversies|geen conversies|niet[- ]converterend/i;

function superlatiefMetriek(woord: string, zelfstandig: string): Metriek | null {
  const z = zelfstandig.toLowerCase();
  if (z === "cpa") return "cpa";
  if (z === "roas") return "roas";
  if (z === "conversies") return "conversies";
  if (z === "omzet" || z === "conversiewaarde" || z === "waarde") return "waarde";
  if (woord.toLowerCase() === "duurste" || /kost|spend|uitgav|post/.test(z)) return "kosten";
  return null;
}

function rangordeFout(zin: string, blad: FeitenBlad): PoortFout | null {
  const m = SUPERLATIEF.exec(zin);
  if (!m) return null;
  const metriek = superlatiefMetriek(m[1], m[2]);
  const gerangschikt = new Set(blad.lijsten.map((l) => l.niveau));
  const namen = entiteitenOpRegel(zin, blad.register)
    .filter((n) => n !== "account")
    .map((naam) => ({ naam, niveau: blad.register.entiteiten.get(naam) as Niveau | undefined }))
    .filter((x): x is { naam: string; niveau: Niveau } => !!x.niveau && gerangschikt.has(x.niveau));
  if (namen.length !== 1) return null;
  const { naam, niveau } = namen[0];
  const zonder = ZONDER_CONVERSIES.test(zin);
  const lijsten = blad.lijsten.filter((l) => l.niveau === niveau && (!zonder || l.zonderConversies) && (metriek === null || l.metriek === metriek)
    && (zonder || !l.zonderConversies));
  if (lijsten.length === 0) return null;
  const plaatsen = lijsten.map((l) => ({ l, p: plaatsIn(l, naam) }));
  if (plaatsen.some((x) => x.p === 1)) return null;
  const bekend = plaatsen.filter((x) => x.p !== null).sort((a, b) => a.p! - b.p!)[0];
  return {
    regel: "rangorde_onjuist",
    getal: null,
    uitleg: bekend
      ? `"${m[1]}" over "${naam}", maar die staat op plaats ${bekend.p} van {${bekend.l.id}} (${bekend.l.titel}); nummer 1 is "${bekend.l.leden[0].naam}"`
      : `"${m[1]}" over "${naam}", die niet in {${lijsten[0].id}} (${lijsten[0].titel}) staat`,
  };
}

// ── Het label van een getal ─────────────────────────────────────────────────

const PROCENT_METRIEK = new Set<Metriek>(["ctr", "cvr", "is", "is_budget", "is_rang", "benutting"]);

// Een vergelijking die de tekst UITDRUKKELIJK noemt, vlak bij het getal. cijfercontrole raadt het label
// uit een venster van 70 tekens en vult zonder woord een standaard in (maand of jaar bij een richting);
// dat is goed genoeg om een kandidaat te vinden, maar niet om een zin weg te gooien. De poort weigert een
// getal met een ander label alleen als het label er staat.
const EXPLICIETE_RELATIE: Array<[RegExp, Relatie]> = [
  [/\bMoM\b|maand[- ]op[- ]maand|(?:t\.o\.v\.|ten opzichte van|tov|vs\.?|tegenover)\s+(?:de\s+)?(?:voorgaande|vorige)\s+maand|\bvorige maand\b|\bmaand daarvoor\b/gi, "mom"],
  [/\bYoY\b|jaar[- ]op[- ]jaar|\bvorig jaar\b|year[- ]over[- ]year/gi, "yoy"],
  [/gemiddeld\w*|\bmediaan\b/gi, "vs_gemiddelde"],
  [/\btarget\w*|\bdoel(?:stelling)?\b/gi, "doel"],
  // Niet "van het account": "de CPA van het account" is geen aandeel.
  [/\baandeel\b|van de (?:kosten|spend|uitgaven)\b|van het budget\b/gi, "aandeel"],
  [/\btegenover\b|\bversus\b/gi, "verschil"],
];

function expliciteRelatie(zin: string, start: number, eind: number): Relatie | null {
  const van = Math.max(0, start - 45);
  const tot = Math.min(zin.length, eind + 60);
  let beste: { r: Relatie; d: number } | null = null;
  for (const [re, r] of EXPLICIETE_RELATIE) {
    for (const m of zin.slice(van, tot).matchAll(re)) {
      const a = van + (m.index ?? 0);
      const b = a + m[0].length;
      const tussen = a >= eind ? zin.slice(eind, a) : zin.slice(b, start);
      if (/[;]|\.\s|\),|\s[-–]\s/.test(tussen)) continue;
      const d = a >= eind ? a - eind : b <= start ? start - b : 0;
      if (!beste || d < beste.d) beste = { r, d };
    }
  }
  return beste?.r ?? null;
}

/** Past het getal bij een feit van dezelfde entiteit en metriek met deze vergelijking? */
function pastBijRelatie(t: GetoetstGetal, relatie: Relatie, blad: FeitenBlad): boolean {
  const f = t.feit;
  if (!f) return false;
  const marge = t.getal.stap + 1e-9;
  return blad.feiten.some((x) => x.niveau === f.niveau && x.naam === f.naam && (x.campagne ?? "") === (f.campagne ?? "")
    && x.metriek === f.metriek && x.relatie === relatie && x.periode === f.periode && Math.abs(Math.abs(x.waarde) - Math.abs(t.getal.waarde)) <= marge);
}
const VERANDERING = new Set<Relatie>(["mom", "yoy", "vs_gemiddelde", "verschil", "doel"]);

/** Een zin die over een week gaat: het woord week, of een datumbereik binnen één maand ("3 tot 9 maart"). */
export const NOEMT_WEEK = /\bweek\b|\bweken\b|\bweek\s*\d|\b\d{1,2}\s*(?:tot(?:\s+en\s+met)?|t\/m|-|–)\s*\d{1,2}\s+(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december|jan|feb|mrt|apr|jun|jul|aug|sep|okt|nov|dec)\b/i;

/** Staat dit getal als weekfeit op het blad (niveau week, bij een genoemde campagne of het account), op de afronding? */
function isWeekfeit(g: AnalyseGetal, blad: FeitenBlad): boolean {
  if (!g.metrieken || g.metrieken.length === 0) return false;
  const marge = Math.max(0.006, Math.abs(g.waarde) * 0.005);
  return blad.feiten.some((f) => f.niveau === "week" && g.metrieken!.includes(f.metriek) && f.relatie === "waarde"
    && (!f.campagne || g.entiteiten.length === 0 || g.entiteiten.includes(f.campagne))
    && Math.abs(Math.abs(f.waarde) - Math.abs(g.waarde)) <= marge);
}

/**
 * Het ene feit waar de woorden rond het getal op wijzen, of null als dat er niet precies één is.
 * Eén entiteit (of het account plus één andere bij een afstand tot het accountgemiddelde), één
 * metriek, één soort vergelijking en één periode.
 */
function feitVoorLabel(t: GetoetstGetal, blad: FeitenBlad): BladFeit | null {
  const g = t.getal;
  if (!g.metrieken || g.metrieken.length !== 1) return null;
  const metriek = g.metrieken[0];
  // cijfercontrole zet "waarde" erbij voor een procentmetriek (CTR, CVR, IS), en zonder relatiewoord
  // "waarde" en "aandeel" (zonder richting) of "mom" en "yoy" (met richting): dat laatste is niet te kiezen.
  const set = new Set(g.relaties);
  let relatie: Relatie;
  if (g.soort !== "percentage") relatie = "waarde";
  else if (set.size === 1) relatie = g.relaties[0];
  else if (set.size === 2 && set.has("waarde") && set.has("aandeel")) {
    if (!PROCENT_METRIEK.has(metriek)) return null;
    relatie = "waarde";
  } else {
    const anders = [...set].filter((r) => r !== "waarde");
    if (anders.length !== 1 || !PROCENT_METRIEK.has(metriek)) return null;
    relatie = anders[0];
  }
  if (g.periodes && g.periodes.length !== 1) return null;
  const periode = g.periodes?.[0] ?? blad.focusMaand;
  let entiteiten = g.entiteiten;
  let basis: string | undefined;
  // "Alfa: CPA 86% hoger dan het accountgemiddelde": de entiteit is Alfa, de basis het account.
  if (relatie === "vs_gemiddelde" && entiteiten.length === 2 && entiteiten.includes("account")) {
    entiteiten = entiteiten.filter((e) => e !== "account");
    basis = "account";
  }
  // Zonder genoemde entiteit: het account, maar alleen voor een slip (zie herstelGetal). "€ 2.711,64
  // kosten" op zondag 12-16 uur is geen accounttotaal van 28.758,10.
  if (entiteiten.length > 1) return null;
  const naam = entiteiten[0] ?? "account";
  const niveau: Niveau | undefined = naam === "account" ? "account" : blad.register.entiteiten.get(naam);
  if (!niveau) return null;
  const kandidaten = zoekFeiten(blad, { niveau, naam, metriek, relatie, periode, campagne: niveau === "account" ? undefined : null, basis })
    // Een spreidings- of doelfeit is geen "waarde in de maand"; een afgekapt feit is geen herstel.
    .filter((f) => (relatie !== "waarde" || !f.basis) && f.status !== "afgekapt");
  return kandidaten.length === 1 ? kandidaten[0] : null;
}

const NL = (d: number) => new Intl.NumberFormat("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });
const GETAL_IN = /[-+−]?\d[\d.,  ]*\d|[-+−]?\d/;

/** Het getal in een vondst ("€361,82", "CPA 45", "-95,82%") vervangen door het feit, in dezelfde schrijfwijze. */
function vervangGetal(vondst: string, stap: number, f: BladFeit): string | null {
  const m = GETAL_IN.exec(vondst);
  if (!m) return null;
  const decimalen = stap < 1 ? Math.min(2, Math.round(-Math.log10(stap))) : 0;
  const metTeken = /^[-+−]/.test(m[0]);
  const w = f.soort === "percentage" && metTeken ? f.waarde : Math.abs(f.waarde);
  const tekst = `${metTeken ? (w > 0 ? "+" : w < 0 ? "-" : "") : ""}${NL(decimalen).format(Math.abs(w))}`;
  return vondst.slice(0, m.index) + tekst + vondst.slice(m.index + m[0].length);
}

interface Vervanging { start: number; eind: number; door: string }

/**
 * Hoe ver een getal zonder kerntreffer van het feit mag liggen om het nog te herstellen: een
 * afrondings- of rekenslip (-95,82 voor -95,68; 361,82 voor 356,84; 43,1 voor 40,0), geen ander
 * getal. Verder weg is het een bewering over iets anders ("27,48 spend" voor een campagne van
 * 1.001,71 was de som van twee zoektermen), en dan valt de zin weg.
 */
export const MAX_HERSTEL_AFWIJKING = 0.1;

/** Het herstel van één getal in een zin (posities in de zin) met het feit dat erin komt, of null. */
function herstelGetal(t: GetoetstGetal, zin: string, blad: FeitenBlad, andereEntiteit = false): { vervangingen: Vervanging[]; feitId: string } | null {
  const g = t.getal;
  // Alleen de richting fout: het richtingswoord omdraaien (of het teken), het getal laten staan.
  if (t.oordeel === "verkeerd_gelabeld" && t.afwijking?.length === 1 && t.afwijking[0] === "richting" && t.feit) {
    const feitId = (t.feit as BladFeit).id;
    if (/^[-+−]/.test(g.tekst.trim())) {
      const nieuw = vervangGetal(g.tekst, g.stap, t.feit as BladFeit);
      return nieuw ? { vervangingen: [{ start: g.start, eind: g.eind, door: nieuw }], feitId } : null;
    }
    const w = richtingswoordBij(zin, g.start, g.eind);
    return w ? { vervangingen: [{ start: w.start, eind: w.eind, door: draaiWoord(w.woord) }], feitId } : null;
  }
  const f = feitVoorLabel(t, blad);
  if (!f) return null;
  // Jury maandrun 19 december 2026, verbeterpunt 10: "In de week van <datum> was de ROAS <x>" (een juist weekcijfer) werd
  // hersteld naar de MAANDwaarde van de campagne, met het label van de week erachter. Een zin over een week krijgt nooit een maand- of vensterwaarde.
  if (NOEMT_WEEK.test(zin) && f.niveau !== "week") return null;
  // Een kerntreffer (zelfde entiteit en metriek, ander label) mag ver af liggen: de waarde bestond, het
  // label niet. Anders alleen een slip. Zonder genoemde entiteit altijd alleen een slip.
  // Een getal van een andere entiteit bij een genoemde entiteit: dezelfde metriek bestond, alleen bij
  // de verkeerde; dat mag net zo ver af liggen als een kerntreffer.
  const kern = t.oordeel === "verkeerd_gelabeld" && (t.kern === true || andereEntiteit) && g.entiteiten.length > 0;
  const afwijking = Math.abs(Math.abs(g.waarde) - Math.abs(f.waarde)) / Math.max(Math.abs(f.waarde), 1e-9);
  if (!kern && afwijking > MAX_HERSTEL_AFWIJKING) return null;
  const nieuw = vervangGetal(g.tekst, g.stap, f);
  if (!nieuw) return null;
  const uit: Vervanging[] = [{ start: g.start, eind: g.eind, door: nieuw }];
  if (VERANDERING.has(f.relatie) && !/^[-+−]/.test(g.tekst.trim()) && f.waarde !== 0) {
    const w = richtingswoordBij(zin, g.start, g.eind);
    if (w && w.teken !== Math.sign(f.waarde)) uit.push({ start: w.start, eind: w.eind, door: draaiWoord(w.woord) });
  }
  return { vervangingen: uit, feitId: f.id };
}

// ── Strenger dan cijfercontrole (review B1) ─────────────────────────────────

// Een richting IN DE TIJD. "Hoger", "meer" en "boven" horen ook bij een afstand tot het gemiddelde
// ("86% hoger dan gemiddeld"); "steeg" en "daalde" niet.
const TIJDRICHTING = /\b(?:stijgt|steeg|stegen|gestegen|stijging|daalt|daalde|daalden|gedaald|daling|toename|afname|toegenomen|afgenomen|groeide|gegroeid|kromp|gekrompen|opgelopen|teruggelopen|increase[ds]?|decrease[ds]?|rose|fell)\b/i;
const GEEN_TIJD: ReadonlySet<Relatie> = new Set<Relatie>(["vs_gemiddelde", "verschil", "doel"]);

function tijdrichtingBij(zin: string, start: number, eind: number): boolean {
  const w = richtingswoordBij(zin, start, eind);
  return !!w && TIJDRICHTING.test(w.woord);
}

const accountRegisters = new WeakMap<FeitenBlad, Feitenregister>();

/** Het register met alleen de accountfeiten: waartegen een getal zonder genoemde entiteit telt. */
function accountRegister(blad: FeitenBlad): Feitenregister {
  const bestaand = accountRegisters.get(blad);
  if (bestaand) return bestaand;
  const r = blad.register;
  const index = {} as Feitenregister["index"];
  for (const soort of Object.keys(r.index) as GetalSoort[]) {
    const feiten = r.index[soort].feiten.filter((f) => f.niveau === "account");
    index[soort] = { abs: Float64Array.from(feiten.map((f) => Math.abs(f.waarde))), feiten };
  }
  const uit: Feitenregister = { ...r, feiten: r.feiten.filter((f) => f.niveau === "account"), index };
  accountRegisters.set(blad, uit);
  return uit;
}

/** Staat het getal in een stuk tekst dat de code zelf heeft ingevuld (een verwijzing)? */
function isIngevuld(zin: string, start: number, eind: number, blad: FeitenBlad): boolean {
  for (const tekst of blad.ingevuld.keys()) {
    let i = zin.indexOf(tekst);
    while (i >= 0) {
      if (i <= start && i + tekst.length >= eind) return true;
      i = zin.indexOf(tekst, i + 1);
    }
  }
  return false;
}

const isAfgekapt = (f: Feit | undefined): boolean => (f as BladFeit | undefined)?.status === "afgekapt";

/** Gaat het getal over een entiteit (of een feit) uit een bron die op zijn limiet stopte? */
function afgekaptBetrokken(t: GetoetstGetal, blad: FeitenBlad): boolean {
  if (Object.keys(blad.afgekapt).length === 0) return false;
  if ((t.oordeel === "gevonden" || t.kern) && isAfgekapt(t.feit)) return true;
  return t.getal.entiteiten.some((e) => {
    const niveau = blad.register.entiteiten.get(e);
    return !!niveau && !!blad.afgekapt[niveau];
  });
}

// ── Valuta ──────────────────────────────────────────────────────────────────

const VALUTA_VOOR = new RegExp(`(${BEDRAGTEKEN_BRON})(\\s?)(?=[-+−]?\\d)`, "g");
const VALUTA_NA = new RegExp(`(\\d[\\d.,]*\\d|\\d)(\\s?)(${BEDRAGWOORD_NA_BRON})`, "gi");

/** Welke valuta een teken of woord noemt; "$" is dubbelzinnig (dollar van welk land). */
function valutaVanTeken(teken: string): string | "$" | null {
  const t = teken.trim();
  if (t === "€" || /^euro$/i.test(t)) return "EUR";
  if (/^dollars?$/i.test(t)) return "$";
  if (t === "$") return "$";
  if (t === "£") return "GBP";
  if (t === "¥") return "JPY";
  const voorvoegsel: Record<string, string> = { US$: "USD", CA$: "CAD", C$: "CAD", AU$: "AUD", A$: "AUD", NZ$: "NZD", HK$: "HKD", SG$: "SGD" };
  if (voorvoegsel[t]) return voorvoegsel[t];
  return normaliseerValuta(t);
}

function tekenKlopt(teken: string, valuta: string | null): boolean {
  const v = valutaVanTeken(teken);
  if (!valuta) return false;
  if (v === "$") return valutaTeken(valuta).includes("$");
  return v === valuta;
}

/** Een verkeerd valutateken in een zin, met het herstel (posities in de zin). */
function valutaFouten(zin: string, valuta: string | null): Array<{ fout: PoortFout; vervanging: Vervanging }> {
  const uit: Array<{ fout: PoortFout; vervanging: Vervanging }> = [];
  const juist = valutaTeken(valuta);
  for (const m of zin.matchAll(VALUTA_VOOR)) {
    if (tekenKlopt(m[1], valuta)) continue;
    const start = m.index ?? 0;
    uit.push({
      fout: { regel: "valutateken", getal: m[0].trim(), uitleg: valuta ? `"${m[1]}" op een account in ${valuta}` : `"${m[1]}" terwijl de valuta van het account onbekend is` },
      vervanging: { start, eind: start + m[0].length, door: juist ? `${juist}${m[2] || " "}` : "" },
    });
  }
  for (const m of zin.matchAll(VALUTA_NA)) {
    if (tekenKlopt(m[3], valuta)) continue;
    const start = m.index ?? 0;
    const g = leesGetal(m[1]);
    if (!g) continue;
    const decimalen = g.stap < 1 ? Math.min(2, Math.round(-Math.log10(g.stap))) : 0;
    uit.push({
      fout: { regel: "valutateken", getal: m[0].trim(), uitleg: valuta ? `"${m[3]}" op een account in ${valuta}` : `"${m[3]}" terwijl de valuta van het account onbekend is` },
      vervanging: { start, eind: start + m[0].length, door: formatBedrag(g.waarde, valuta, { decimalen }) },
    });
  }
  return uit;
}

/** Het valutaherstel binnen een stuk tekst (de vervanging van een getal neemt zijn teken mee). */
function herstelValutaIn(tekst: string, valuta: string | null): string {
  const fouten = valutaFouten(tekst, valuta);
  if (fouten.length === 0) return tekst;
  return pasToe(tekst, fouten.map((f) => f.vervanging)) ?? tekst;
}

// ── Eén tekst ───────────────────────────────────────────────────────────────

interface ZinToets { fouten: PoortFout[]; herstel: Vervanging[] | null; feiten: Set<string>; uitBron: number }

// ── De eigen rijen van een stap (de bron) ───────────────────────────────────
//
// Jury maandrun 18 december 2026, verbeterpunt 8: de poort haalde zinnen weg met getallen die exact in de eigen rijen van
// de stap stonden (uurblokken over twaalf maanden, plaatsingen, de som van de producten zonder conversie): rijen die de
// route in de prompt zet maar die niet op het blad staan. Een getal dat NIET op het blad staat (getal_buiten_blad), mag
// blijven als het in de bron staat. Alleen voor getal_buiten_blad: een getal met een VERKEERD LABEL blijft een fout, ook als
// het ergens in de bron staat (86,0% is de afstand tot het gemiddelde, niet de maandverandering), en een accounttotaal bij
// een object ook. De bron is alleen data van de code (de prompt van de stap zonder modeltekst); de route geeft nooit
// eerdere conclusies mee.
//
// Review 18 december 2026 (punt 2): "één gedeeld woord van vier letters" was te ruim. Een stapprompt heeft dertien maanden
// campagnerijen, dus een toevallige treffer was eerder regel dan uitzondering: "De CPA van <campagne> steeg in november naar
// US$ 187" bleef staan op de klikken van augustus, "CPA steeg 24,0%" op een bron met -24,0%, en een fout novembercijfer
// van een campagne op haar augustuskosten (terwijl het blad de echte novemberkosten had). Nu moet ALLES kloppen:
//   1. het blad gaat voor: noemt het getal een entiteit en een metriek waarvoor het blad in die periode een feit heeft, dan
//      beslist het blad en telt de bron niet;
//   2. het teken: een getal met teken (of een percentage met een richting, "steeg 24%") alleen op een bronwaarde met
//      hetzelfde teken;
//   3. de periode: noemt de zin een maand, dan staat die maand op de bronregel;
//   4. de soort: staat het getal in een tabelkolom (of na een woord) met een metriek, dan is dat een metriek van het getal;
//   5. de naam: de bronregel en de zin delen een entiteit uit het register, of de zin noemt het label van de rij (de eerste
//      cel die geen getal of datum is: een uurblok, een plaatsing). Een los woord ("shopping", "search") telt niet.

const MAAND_NAAM: Array<[RegExp, number]> = [
  "januari|january|jan", "februari|february|feb", "maart|march|mrt|mar", "april|apr", "mei|may", "juni|june|jun",
  "juli|july|jul", "augustus|august|aug", "september|sept|sep", "oktober|october|okt|oct", "november|nov", "december|dec",
].map((w, i) => [new RegExp(`(?<![\\p{L}])(?:${w})(?![\\p{L}])`, "iu"), i + 1]);
const ISO_MAAND = /\b20\d\d-(0[1-9]|1[0-2])\b/g;

/** De maanden (1-12) die een tekst noemt: bij naam (Nederlands of Engels) of als 2026-11. */
function maandenIn(t: string): Set<number> {
  const uit = new Set<number>();
  for (const [re, m] of MAAND_NAAM) if (re.test(t)) uit.add(m);
  for (const m of t.matchAll(ISO_MAAND)) uit.add(Number(m[1]));
  return uit;
}

/** Een getal in een tabelcel of tekstregel, met teken als het er echt staat (niet het streepje van 2026-08 of 6-12). */
const GETAL_TOKEN = /[-+−]?\d[\d.,]*\d|[-+−]?\d/g;

/** Wat de code over een regel van de bron weet: tabelkop, kolommen en het label van de rij. Lui, per regel één keer. */
interface BronRegel {
  /** De cellen (begin en eind in de regel), of null voor een regel die geen tabelrij is. */
  cellen: Array<[number, number]> | null;
  /** De metriek per kolom uit de kop van de tabel (null: geen kop of geen metriek). */
  kolomMetriek: Array<Metriek | null>;
  /** Het label van de rij (eerste cel die geen getal of datum is), of de tekst vóór de dubbelepunt; null als er geen is. */
  label: string | null;
  /** Entiteiten uit het register op deze regel (zonder het account). */
  entiteiten: string[] | null;
}

/** De getallen van de bron, op absolute waarde gesorteerd, met hun regel. Eén keer per stap gebouwd. */
export interface BronIndex {
  waarden: Float64Array;
  stappen: Float64Array;
  regelVan: Int32Array;
  /** Positie van het getal in zijn regel. */
  posVan: Int32Array;
  /** -1 met minteken, +1 met plusteken, 0 zonder. */
  tekenVan: Int8Array;
  regels: string[];
  /** Per regel: de regel met de kop van zijn tabel, of -1. */
  kopVan: Int32Array;
  /** Per regel het scheidingsteken van zijn tabel ("\t" of "|"), of "". */
  scheiding: string[];
  info: Map<number, BronRegel>;
}

const tabelScheiding = (r: string): string => (r.includes("\t") ? "\t" : /^\s*\|.*\|\s*$/.test(r) ? "|" : "");
const isScheidingsregel = (r: string) => /^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/.test(r);

/** Bouwt de index van de bron (de prompt van een stap): elk getal met zijn regel. Lineair in de lengte van de bron. */
export function maakBronIndex(bron: string): BronIndex {
  const regels = bron.split("\n");
  const rijen: Array<[number, number, number, number, number]> = [];
  const kopVan = new Int32Array(regels.length).fill(-1);
  const scheiding: string[] = new Array(regels.length).fill("");
  let kop = -1;
  let vorige = "";
  regels.forEach((r, i) => {
    const sch = tabelScheiding(r);
    if (sch && isScheidingsregel(r)) { scheiding[i] = sch; kopVan[i] = kop; return; }
    if (sch) {
      if (sch !== vorige || kop < 0) kop = i;
      kopVan[i] = kop; scheiding[i] = sch;
    } else kop = -1;
    vorige = sch;
    for (const m of r.matchAll(GETAL_TOKEN)) {
      const pos = m.index ?? 0;
      const voor = pos > 0 ? r[pos - 1] : " ";
      // "2026-08-01", "6-12", "Q4-2026": het streepje hoort bij het woord ervoor, geen minteken.
      const ruw = /[\p{L}\p{N}]/u.test(voor) ? m[0].replace(/^[-+−]/, "") : m[0];
      const g = leesGetal(ruw);
      if (!g) continue;
      const teken = /^[-−]/.test(ruw) ? -1 : /^\+/.test(ruw) ? 1 : 0;
      rijen.push([Math.abs(g.waarde), g.stap, i, pos + (m[0].length - ruw.length), teken]);
    }
  });
  rijen.sort((a, b) => a[0] - b[0]);
  return {
    waarden: Float64Array.from(rijen.map((r) => r[0])), stappen: Float64Array.from(rijen.map((r) => r[1])),
    regelVan: Int32Array.from(rijen.map((r) => r[2])), posVan: Int32Array.from(rijen.map((r) => r[3])),
    tekenVan: Int8Array.from(rijen.map((r) => r[4])), regels, kopVan, scheiding, info: new Map(),
  };
}

/** De posities van een getal in de bron (binnen de afronding van de grofste schrijfwijze), als index in de arrays. */
function bronTreffers(bron: BronIndex, waarde: number, stap: number): number[] {
  const v = Math.abs(waarde);
  const lo = v - Math.max(stap, 1) / 2 - 1e-9;
  let a = 0, b = bron.waarden.length;
  while (a < b) { const m = (a + b) >> 1; if (bron.waarden[m] < lo) a = m + 1; else b = m; }
  const uit: number[] = [];
  for (let i = a; i < bron.waarden.length && bron.waarden[i] <= v + Math.max(stap, 1) / 2 + 1e-9; i++) {
    if (Math.abs(bron.waarden[i] - v) <= Math.max(stap, bron.stappen[i]) / 2 + 1e-9) uit.push(i);
  }
  return uit;
}

const cellenVan = (r: string, sch: string): Array<[number, number]> => {
  const uit: Array<[number, number]> = [];
  let begin = 0;
  for (let i = 0; i <= r.length; i++) {
    if (i === r.length || r[i] === sch) { uit.push([begin, i]); begin = i + 1; }
  }
  return uit;
};
const GEEN_LABEL = /^[\s\d.,:%+\-−/()]*$|^\s*20\d\d-\d\d(?:-\d\d)?\s*$/;
/** Woorden die nooit alleen een rij dragen: een kanaal of campagnetype, een metriek, een woord als "totaal". */
const GENERIEK_LABEL = /^(?:search|zoeken|shopping|pmax|performance max|display|video|youtube|demand gen|discovery|app|mobile|mobiel|desktop|tablet|totaal|total|account|overig|other|cost|kosten|conversions|conversies|clicks|klikken|roas|cpa|cpc|ctr|campagne|campaign|null)$/i;

function regelInfo(bron: BronIndex, r: number, register: Pick<Feitenregister, "entiteiten" | "aliassen">): BronRegel {
  const al = bron.info.get(r);
  if (al) return al;
  const tekst = bron.regels[r];
  const sch = bron.scheiding[r];
  let cellen: Array<[number, number]> | null = null;
  let kolomMetriek: Array<Metriek | null> = [];
  let label: string | null = null;
  if (sch) {
    cellen = cellenVan(tekst, sch);
    const kop = bron.kopVan[r];
    if (kop >= 0 && kop !== r) {
      const kt = bron.regels[kop];
      kolomMetriek = cellenVan(kt, sch).map(([a, b]) => metriekUitNaam(kt.slice(a, b).trim()));
      for (const [a, b] of cellen) {
        const c = tekst.slice(a, b).trim();
        if (c && !GEEN_LABEL.test(c)) { label = c; break; }
      }
    }
  } else {
    const m = /^\s*(?:[-*•]\s*)?([^:\n]{3,80}?)\s*:/.exec(tekst);
    if (m && !GEEN_LABEL.test(m[1])) label = m[1].trim();
  }
  if (label && (label.length < 3 || GENERIEK_LABEL.test(label))) label = null;
  const info: BronRegel = { cellen, kolomMetriek, label, entiteiten: entiteitenOpRegel(tekst, register).filter((e) => e !== "account") };
  bron.info.set(r, info);
  return info;
}

/** De metriek van de plek waar het getal staat: de kolomkop, of in een tekstregel het woord direct ervoor. */
function metriekOpPlek(bron: BronIndex, i: number, info: BronRegel): Metriek | null {
  const pos = bron.posVan[i];
  const tekst = bron.regels[bron.regelVan[i]];
  if (info.cellen) {
    const k = info.cellen.findIndex(([a, b]) => pos >= a && pos < b);
    return k >= 0 ? info.kolomMetriek[k] ?? null : null;
  }
  // "kosten 3.411,50, klikken 187": het stuk tussen het vorige getal of scheidingsteken en dit getal.
  const voor = tekst.slice(Math.max(0, pos - 30), pos);
  const stuk = voor.split(/[,;|()]|\d/).at(-1) ?? "";
  return stuk.trim() ? metriekUitNaam(stuk) : null;
}

const woordIn = (zin: string, naam: string): boolean => {
  const z = zin.toLowerCase(), n = naam.toLowerCase();
  let i = z.indexOf(n);
  while (i >= 0) {
    const voor = i === 0 ? " " : z[i - 1], na = z[i + n.length] ?? " ";
    if (!/[\p{L}\p{N}]/u.test(voor) && !/[\p{L}\p{N}]/u.test(na)) return true;
    i = z.indexOf(n, i + 1);
  }
  return false;
};

/** Het teken dat de zin aan het getal geeft: een echt teken, of bij een percentage het richtingswoord ("steeg 24%"). */
function tekenInZin(g: AnalyseGetal): number {
  const t = g.tekst.trim();
  if (/^[-−]/.test(t)) return -1;
  if (/^\+/.test(t)) return 1;
  return g.soort === "percentage" ? Math.sign(g.richting) : 0;
}

/**
 * Heeft het blad een feit voor het label van dit getal (een entiteit die de zin noemt, een metriek, de periode)? Dan beslist
 * het blad, niet de bron: "<campagne> kostte in november <bedrag van augustus>" is een fout, ook als dat bedrag in de bron staat.
 */
function bladKentLabel(g: AnalyseGetal, blad: FeitenBlad): boolean {
  if (!g.metrieken || g.metrieken.length === 0 || g.entiteiten.length === 0) return false;
  const periodes = g.periodes ?? [blad.focusMaand];
  const relaties: Relatie[] = g.relaties.length > 0 ? g.relaties : ["waarde"];
  const namen = new Set(g.entiteiten.map((e) => e.toLowerCase()));
  return blad.feiten.some((f) => g.metrieken!.includes(f.metriek) && periodes.includes(f.periode) && relaties.includes(f.relatie)
    && (f.niveau === "account" ? namen.has("account") : namen.has(f.naam.toLowerCase())));
}

/** De treffers in de bron met dezelfde soort (kolom of woord met een metriek van het getal) en een passend teken. */
function soortTreffers(bron: BronIndex, g: AnalyseGetal, blad: FeitenBlad): Array<{ i: number; info: BronRegel; metriek: Metriek | null }> {
  const zinTeken = tekenInZin(g);
  const uit: Array<{ i: number; info: BronRegel; metriek: Metriek | null }> = [];
  for (const i of bronTreffers(bron, g.waarde, g.stap)) {
    const b = bron.tekenVan[i];
    if (zinTeken === -1 ? b !== -1 : zinTeken === 1 ? b === -1 : false) continue;
    const info = regelInfo(bron, bron.regelVan[i], blad.register);
    const metriek = metriekOpPlek(bron, i, info);
    if (metriek && g.metrieken && g.metrieken.length > 0 && !g.metrieken.includes(metriek)) continue;
    uit.push({ i, info, metriek });
  }
  return uit;
}

/** Staat het getal in de bron met hetzelfde label: zelfde soort, teken en maand, op een regel die een naam met de zin deelt? */
function inBronBijNaam(bron: BronIndex, g: AnalyseGetal, zin: string, blad: FeitenBlad): boolean {
  if (bladKentLabel(g, blad)) return false;
  const treffers = soortTreffers(bron, g, blad);
  if (treffers.length === 0) return false;
  const maanden = maandenIn(zin);
  const zinEntiteiten = new Set([...g.entiteiten, ...entiteitenOpRegel(zin, blad.register)].filter((e) => e !== "account").map((e) => e.toLowerCase()));
  return treffers.some(({ i, info }) => {
    const regel = bron.regels[bron.regelVan[i]];
    if (maanden.size > 0 && ![...maandenIn(regel)].some((m) => maanden.has(m))) return false;
    if ((info.entiteiten ?? []).some((e) => zinEntiteiten.has(e.toLowerCase()))) return true;
    return !!info.label && woordIn(zin, info.label);
  });
}

/**
 * Voor de poortfout: staat het getal in de bron met dezelfde soort (een kolom of woord met een metriek van het getal)? Een
 * kaal getal ergens in een grote prompt telt niet: kleine gehele getallen en percentages staan daar bijna altijd wel
 * (review 18 december 2026, punt 9: anders gaat de poortfout bij elke stap af).
 */
function inBronZelfdeSoort(bron: BronIndex, g: AnalyseGetal, blad: FeitenBlad): boolean {
  if (!g.metrieken || g.metrieken.length === 0) return false;
  return soortTreffers(bron, g, blad).some((t) => t.metriek !== null);
}

// ── Code-teksten: de wijzigingsfeiten ───────────────────────────────────────

const ws = (t: string) => t.replace(/[\u00a0\u202f]/g, " ");

/**
 * Staat het getal in een letterlijke kopie van een tekst die de code zelf schreef: de wijziging van een wijzigingsfeit
 * ("budget van US$ 410 naar US$ 60 per dag (-85%)", D10; verzonnen bedragen)? Die tekst is uit ads_change_history gerekend; een zin die hem
 * overneemt, viel als getal_buiten_blad weg (jury maandrun 18 december 2026).
 */
function inCodeTekst(zin: string, start: number, eind: number, blad: FeitenBlad): boolean {
  const z = ws(zin);
  for (const w of blad.wijzigingen ?? []) {
    for (const tekst of [w.soort, w.tekst]) {
      const t = ws(tekst ?? "");
      if (t.length < 6) continue;
      let i = z.indexOf(t);
      while (i >= 0) {
        if (i <= start && i + t.length >= eind) return true;
        i = z.indexOf(t, i + 1);
      }
    }
  }
  return false;
}

// ── "Dit SKU": de entiteit van de vorige zin ────────────────────────────────

const ANAFOOR = /^\s*(?:[-*•]\s*)?(?:(?:binnen|in|bij|voor|van|op|uit)\s+)?(?:dit|deze|die|dat|dezelfde|hetzelfde)\s+(sku|product|artikel|item|campagne|zoekterm|term|advertentiegroep|advertentie|groep|plaatsing|doelgroep)\b/i;
const ANAFOOR_NIVEAU: Record<string, Niveau> = {
  sku: "product", product: "product", artikel: "product", item: "product", campagne: "campagne", zoekterm: "zoekterm", term: "zoekterm",
  advertentiegroep: "advertentiegroep", groep: "advertentiegroep", advertentie: "advertentie", plaatsing: "plaatsing", doelgroep: "doelgroep",
};

/**
 * De entiteiten die een zin met "Dit SKU", "Deze campagne", ... erft van de zin ervoor (jury maandrun 18 december 2026): de
 * ene entiteit van dat niveau in de vorige zin, met de campagne die daar genoemd is. Noemt de vorige zin er geen of meer dan
 * één, dan erft hij niets: welke bedoeld is, weet de code dan niet.
 */
function geerfdeEntiteiten(zin: string, vorige: string | null, blad: FeitenBlad): string[] | null {
  const m = ANAFOOR.exec(zin);
  if (!m || !vorige) return null;
  const niveau = ANAFOOR_NIVEAU[m[1].toLowerCase()];
  const daar = entiteitenOpRegel(vorige, blad.register).filter((e) => e !== "account");
  const vanNiveau = daar.filter((e) => blad.register.entiteiten.get(e) === niveau);
  if (vanNiveau.length !== 1) return null;
  const campagnes = niveau === "campagne" ? [] : daar.filter((e) => blad.register.entiteiten.get(e) === "campagne");
  return [...vanNiveau, ...campagnes];
}

/** Waar een tekst over gaat als hij dat zelf niet zegt: de entiteit van een bevinding of een actie. */
export interface TekstContext {
  /** Entiteitnamen zoals het register ze kent ("account" voor het account). */
  entiteiten?: readonly string[];
  /**
   * Het object waar de tekst over gaat als het blad het NIET kent (een advertentie, een product, een campagne buiten
   * het blad). Een getal zonder eigen entiteit telt dan niet als accountcijfer: "trok 9.915 klikken en US$ 28.758,10"
   * over één advertentie zijn de totalen van het account (jury maandrun 11 december 2026, fout c).
   */
  object?: string;
  /** De eigen rijen van de stap (maakBronIndex): een getal buiten het blad dat daar bij een naam uit de zin staat, blijft. */
  bron?: BronIndex;
}

/**
 * De optelbare metrieken: een totaal van het account kan nooit het cijfer van één campagne, advertentie of product zijn
 * (een kostprijs per conversie of een ratio kan toevallig gelijk zijn, een som niet).
 */
const TOTAAL_METRIEKEN: ReadonlySet<Metriek> = new Set<Metriek>(["kosten", "klikken", "vertoningen", "conversies", "waarde"]);

/** Is dit feit een accountcijfer in de maand (geen verandering, geen aandeel)? */
const isAccountWaarde = (f: Feit | undefined): boolean => !!f && f.niveau === "account" && f.relatie === "waarde";

/** De niveaus van één object: een accounttotaal is nooit hun cijfer (land, apparaat en netwerk kunnen het hele account zijn). */
// Geen zoekwoordtype: "EXACT" staat als woord in gewone zinnen ("is exact 1,00"), en een type kan het hele account zijn.
const OBJECT_NIVEAUS: ReadonlySet<Niveau> = new Set<Niveau>(["campagne", "advertentiegroep", "advertentie", "product", "zoekterm", "doelgroep"]);

/**
 * Vlak vóór het getal: het getal is uitdrukkelijk het geheel ("3 van de 80,59 conversies", "van alle 9.915 klikken",
 * "of the US$ 28,758.10", "out of", "het totaal van"). Dan is een accountcijfer bij een object juist bedoeld (review
 * 11 december, I3: die zinnen werden geweigerd).
 */
const GEHEEL_VOOR = /(?:\bvan\s+(?:de|het|alle)|\bvan\s+het\s+totaal(?:\s+van)?|\b(?:het\s+)?totaal(?:\s+van)?|\bof\s+(?:the|all)|\bout\s+of|\btotal(?:\s+of)?)\s*(?:[A-Z]{0,3}\$|€|£)?\s*$/i;

type ObjectOordeel = { soort: "fout"; fout: PoortFout } | { soort: "geheel" } | null;

/**
 * Een accountcijfer bij één object (jury maandrun 11 december 2026, fout c): "Remarketing #2: US$ 28.758,10 spend zonder
 * conversies" en "de advertentie trok 9.915 klikken" waren de accounttotalen. Getoetst VÓÓR de afkapping: een accounttotaal
 * is exact bekend, ook als de bron van het object (advertenties, producten) op zijn limiet stopte.
 *  - Een genoemd object (een campagne, advertentiegroep, ...): alleen een TOTAAL (een ratio kan toevallig gelijk zijn), en
 *    niet als het eigen cijfer van dat object even groot is (een account met één campagne).
 *  - Een object dat het blad niet kent (context.object): elk accountcijfer in de maand.
 * Niet bij een uitdrukkelijke vergelijking met het account ("tegenover het accountgemiddelde", het woord account) of bij
 * "van de"/"of the" vlak ervoor ({soort: "geheel"}: het getal is goed, niet verder toetsen).
 */
function accountcijferBijObject(t: GetoetstGetal, zin: string, start: number, eind: number, blad: FeitenBlad, context: TekstContext): ObjectOordeel {
  const ent = t.getal.entiteiten;
  if (ent.includes("account")) return null;
  const objecten = ent.filter((e) => OBJECT_NIVEAUS.has(blad.register.entiteiten.get(e) as Niveau));
  if (objecten.length === 0 && !context.object) return null;
  const opAccount = toetsGetal({ ...t.getal, entiteiten: [] }, accountRegister(blad));
  const feit = opAccount.feit;
  if (opAccount.oordeel !== "gevonden" || !feit || !isAccountWaarde(feit)) return null;
  if (GEHEEL_VOOR.test(zin.slice(Math.max(0, start - 30), start))) return { soort: "geheel" };
  if (expliciteRelatie(zin, start, eind) === "vs_gemiddelde") return null;
  if (/\baccount\w*/i.test(zin.slice(Math.max(0, start - 40), eind + 40))) return null;
  const id = (feit as BladFeit).id;
  if (objecten.length > 0) {
    const metrieken = t.getal.metrieken ?? [];
    if (metrieken.length !== 1) return null;
    const eigenFeiten = objecten.flatMap((o) => zoekFeiten(blad, { niveau: blad.register.entiteiten.get(o) as Niveau, naam: o, metriek: feit.metriek, relatie: "waarde", periode: feit.periode }));
    // Het eigen cijfer van het object is even groot (een account met één campagne): goed.
    if (eigenFeiten.some((f) => gelijk(f.waarde, feit.waarde, 0.01))) return null;
    const totaal = TOTAAL_METRIEKEN.has(metrieken[0]);
    // Een ratio (CPA, ROAS) kan bij een object toevallig gelijk zijn; is het eigen cijfer bekend en de bron niet afgekapt,
    // dan herstelt de gewone weg hem ("De CPA van Beta was 356,84"). Anders weigeren: "het product had een CPA van
    // US$ 356,84" (de account-CPA; het product zat op ongeveer 355 en zijn bron was afgekapt, stap 6 van 11 december).
    const afgekaptObject = objecten.some((o) => !!blad.afgekapt[blad.register.entiteiten.get(o) as Niveau]);
    if (!totaal && eigenFeiten.length > 0 && !afgekaptObject) return null;
    if (!totaal && metrieken[0] !== feit.metriek) return null;
    return { soort: "fout", fout: { regel: "label_mismatch", getal: t.getal.tekst.trim(), feitId: id, uitleg: `${totaal ? "het accounttotaal" : "een cijfer van het account"} bij ${objecten.map((e) => `"${e}"`).join(", ")}` } };
  }
  return { soort: "fout", fout: { regel: "label_mismatch", getal: t.getal.tekst.trim(), feitId: id, uitleg: `een cijfer van het account bij "${context.object}"` } };
}

/**
 * Jury maandrun 19 december 2026, verbeterpunt 7 (webshop met meubels): "Product pakt <klikken> en <bedrag> spend in
 * <campagne>": dat waren de totalen van de CAMPAGNE, het product kostte minder dan de helft. Een getal van een optelbare metriek bij
 * een product (genoemd, of de entiteit van de bevinding) dat gelijk is aan het cijfer van een campagne en niet aan dat van het
 * product, wordt geweigerd. Niet bij "van de"/"of the" vlak ervoor (het geheel is dan bedoeld) of bij het woord campagne vlak
 * vóór het getal ("de campagne kostte ...").
 */
function campagnetotaalBijProduct(t: GetoetstGetal, zin: string, start: number, blad: FeitenBlad, context: TekstContext): PoortFout | null {
  const niveau = (e: string) => blad.register.entiteiten.get(e);
  const producten = [...new Set([...t.getal.entiteiten, ...(context.entiteiten ?? [])])].filter((e) => niveau(e) === "product");
  if (producten.length === 0) return null;
  const metrieken = t.getal.metrieken ?? [];
  if (metrieken.length !== 1 || !TOTAAL_METRIEKEN.has(metrieken[0])) return null;
  if (GEHEEL_VOOR.test(zin.slice(Math.max(0, start - 30), start)) || /\bcampagne\w*\s+(?:\w+\s+){0,3}$/i.test(zin.slice(Math.max(0, start - 40), start))) return null;
  const w = Math.abs(t.getal.waarde);
  const eigen = producten.flatMap((p) => blad.feiten.filter((f) => f.niveau === "product" && f.naam === p && f.metriek === metrieken[0] && f.relatie === "waarde" && !f.basis));
  if (eigen.some((f) => gelijk(f.waarde, w, 0.01))) return null;
  const campagne = blad.feiten.find((f) => f.niveau === "campagne" && f.metriek === metrieken[0] && f.relatie === "waarde" && !f.basis && gelijk(f.waarde, w, 0.01));
  if (!campagne) return null;
  return { regel: "label_mismatch", getal: t.getal.tekst.trim(), feitId: campagne.id, uitleg: `het totaal van de campagne "${campagne.naam}" bij het product ${producten.map((p) => `"${p}"`).join(", ")}` };
}

/**
 * Het eigen cijfer van een product (de entiteit van de bevinding, of genoemd) in een zin die ook zijn campagne noemt
 * ("Product kostte <eigen bedrag> in <campagne>"): goed, ook al zoekt de cijfercontrole het bij de campagne. Zonder dit
 * "herstelde" de poort het naar het campagnetotaal, precies de fout van verbeterpunt 7 (jury maandrun 19 december 2026).
 */
function eigenProductcijfer(t: GetoetstGetal, blad: FeitenBlad, context: TekstContext): boolean {
  const producten = [...new Set([...t.getal.entiteiten, ...(context.entiteiten ?? [])])].filter((e) => blad.register.entiteiten.get(e) === "product");
  if (producten.length === 0) return false;
  const metrieken = t.getal.metrieken ?? [];
  if (metrieken.length !== 1 || !TOTAAL_METRIEKEN.has(metrieken[0])) return false;
  const w = Math.abs(t.getal.waarde);
  // Een 0 bij een product zegt niets zonder de campagne (een product heeft in veel campagnes 0): die regel blijft.
  if (w === 0) return false;
  return producten.some((p) => blad.feiten.some((f) => f.niveau === "product" && f.naam === p && f.metriek === metrieken[0] && f.relatie === "waarde" && !f.basis && gelijk(f.waarde, w, 0.01)));
}

function toetsZinnen(tekst: string, blad: FeitenBlad, context: TekstContext = {}): Array<{ start: number; eind: number; toets: ZinToets }> {
  const zinnen = splitsZinnen(tekst);
  const uitslag = controleerCijfers(tekst, blad.register);
  // De oorzaak van een bevinding noemt zijn entiteit vaak niet ("Campagne converteert efficiënt (CPA
  // 95,77)"): die staat in entity_name. Zo'n getal telt dan bij die entiteit, niet bij het account.
  const extra = (context.entiteiten ?? []).filter((e) => e === "account" || blad.register.entiteiten.has(e));
  if (extra.length > 0) {
    uitslag.getallen = uitslag.getallen.map((t) => (t.getal.entiteiten.length > 0 ? t : toetsGetal({ ...t.getal, entiteiten: [...extra] }, blad.register)));
  }
  const perZin = zinnen.map(([start, eind]) => ({ start, eind, toets: { fouten: [] as PoortFout[], herstel: [] as Vervanging[] | null, feiten: new Set<string>(), uitBron: 0 } as ZinToets }));
  const zinVan = (pos: number) => perZin.find((z) => pos >= z.start && pos < z.eind) ?? null;
  // "Dit SKU verbruikte ...": een getal zonder eigen entiteit in zo'n zin hoort bij de entiteit van de zin ervoor.
  const erfenis = perZin.map((z, i) => geerfdeEntiteiten(tekst.slice(z.start, z.eind), i > 0 ? tekst.slice(perZin[i - 1].start, perZin[i - 1].eind) : null, blad));
  if (erfenis.some((e) => e !== null)) {
    uitslag.getallen = uitslag.getallen.map((t) => {
      const i = perZin.findIndex((z) => t.getal.start >= z.start && t.getal.start < z.eind);
      const e = i >= 0 ? erfenis[i] : null;
      if (!e) return t;
      if (t.getal.entiteiten.length === 0) return toetsGetal({ ...t.getal, entiteiten: e }, blad.register);
      // "Binnen dezelfde campagne noteerde <product> ...": het product staat er, de campagne komt uit de vorige zin.
      const campagne = e.filter((x) => blad.register.entiteiten.get(x) === "campagne");
      if (campagne.length === 1 && !t.getal.entiteiten.some((x) => blad.register.entiteiten.get(x) === "campagne")) {
        return toetsGetal({ ...t.getal, entiteiten: [...t.getal.entiteiten, ...campagne] }, blad.register);
      }
      return t;
    });
  }

  for (const t0 of uitslag.getallen) {
    let t = t0;
    const z = zinVan(t.getal.start);
    if (!z) continue;
    const zin = tekst.slice(z.start, z.eind);
    let lokaal = { ...t, getal: { ...t.getal, start: t.getal.start - z.start, eind: t.getal.eind - z.start } };
    if (DREMPEL_VOOR.test(zin.slice(Math.max(0, lokaal.getal.start - 25), lokaal.getal.start))) continue;
    if (INGREEP_VOOR.test(zin.slice(Math.max(0, lokaal.getal.start - 90), lokaal.getal.start))) continue;
    // Een letterlijke kopie van een wijzigingsfeit van de code: die getallen zijn uit de wijzigingsgeschiedenis gerekend.
    if (inCodeTekst(zin, lokaal.getal.start, lokaal.getal.eind, blad)) continue;
    const ingevuld = isIngevuld(zin, lokaal.getal.start, lokaal.getal.eind, blad);
    // Een accountcijfer bij één object: vóór de afkapping (review 11 december, B1).
    if (!ingevuld && eigenProductcijfer(t, blad, context)) continue;
    if (!ingevuld) {
      const o = accountcijferBijObject(t, zin, lokaal.getal.start, lokaal.getal.eind, blad, context);
      if (o?.soort === "geheel") continue;
      if (o?.soort === "fout") { z.toets.fouten.push(o.fout); z.toets.herstel = null; continue; }
      const pc = campagnetotaalBijProduct(t, zin, lokaal.getal.start, blad, context);
      if (pc) { z.toets.fouten.push(pc); z.toets.herstel = null; continue; }
    }
    // Een afgekapte bron: niet herstellen en niet weigeren (de code weet niet wat waar is).
    if (afgekaptBetrokken(t, blad)) continue;
    // Zonder genoemde entiteit telt alleen een accountfeit; zonder entiteit en zonder metriek alleen
    // wat de code zelf invulde. Anders is "Dat is een stijging van X%" bij bijna elke X wel ergens raak.
    if (t.oordeel !== "niet_herleidbaar" && !ingevuld && t.getal.entiteiten.length === 0 && (t.zwak || t.feit?.niveau !== "account")) {
      const opAccount = toetsGetal(t.getal, accountRegister(blad));
      // Zwak (geen metriek): ook een accountfeit is dan toeval, tenzij de code het invulde.
      t = opAccount.oordeel === "niet_herleidbaar" || opAccount.zwak ? { ...opAccount, oordeel: "niet_herleidbaar", zwak: false, kern: false } : opAccount;
      lokaal = { ...t, getal: lokaal.getal };
    }
    // Niet op het blad, wel in de eigen rijen van de stap bij een naam uit de zin: een getal uit de data, geen verzinsel.
    if (t.oordeel === "niet_herleidbaar" && context.bron && inBronBijNaam(context.bron, t.getal, zin, blad)) {
      z.toets.uitBron += 1;
      continue;
    }
    if (t.oordeel === "gevonden") {
      // Een getal met teken en een richtingswoord dat het tegenspreekt: "steeg -31,4%" (een ingevulde
      // verwijzing met het verkeerde werkwoord). cijfercontrole leest dan alleen het teken.
      const f0 = t.feit as BladFeit | undefined;
      if (f0 && VERANDERING.has(f0.relatie) && /^[-+−]/.test(t.getal.tekst.trim()) && f0.waarde !== 0) {
        const w = richtingswoordBij(zin, lokaal.getal.start, lokaal.getal.eind);
        if (w && w.eind <= lokaal.getal.start && w.teken !== Math.sign(f0.waarde)) {
          z.toets.fouten.push({ regel: "richting_mismatch", getal: t.getal.tekst.trim(), feitId: f0.id, uitleg: `"${w.woord}" bij ${t.getal.tekst.trim()}` });
          if (z.toets.herstel) z.toets.herstel.push({ start: w.start, eind: w.eind, door: draaiWoord(w.woord) });
          continue;
        }
      }
      // Een niveau met een richtingswoord: "verder gedaald naar 14,98%" tegen de maandverandering.
      const voor = zin.slice(Math.max(0, lokaal.getal.start - 60), lokaal.getal.start);
      const m = NIVEAU_RICHTING.exec(voor);
      const f = t.feit;
      if (m && f && f.relatie === "waarde" && /^\d{4}-\d{2}$/.test(f.periode)) {
        const mom = zoekFeiten(blad, { niveau: f.niveau, naam: f.naam, campagne: f.campagne ?? null, metriek: f.metriek, relatie: "mom", periode: f.periode });
        const teken = NIVEAU_TEKEN[m[1].toLowerCase()];
        if (mom.length === 1 && mom[0].waarde !== 0 && Math.sign(mom[0].waarde) !== teken) {
          z.toets.fouten.push({ regel: "richting_mismatch", getal: t.getal.tekst.trim(), feitId: mom[0].id, uitleg: `"${m[1]}" terwijl {${mom[0].id}} ${mom[0].waarde > 0 ? "omhoog" : "omlaag"} is (${Math.round(mom[0].waarde * 10) / 10}% maand op maand)` });
          if (z.toets.herstel) {
            const woordStart = Math.max(0, lokaal.getal.start - 60) + (m.index ?? 0);
            const verder = /\bverder\s+$/i.exec(zin.slice(0, woordStart));
            const tegendeel = NIVEAU_TEGENDEEL[m[1].toLowerCase()];
            const door = m[1][0] === m[1][0].toUpperCase() ? tegendeel[0].toUpperCase() + tegendeel.slice(1) : tegendeel;
            z.toets.herstel.push({ start: verder ? verder.index : woordStart, eind: woordStart + m[1].length, door });
          }
        }
      }
      continue;
    }
    // Verkeerd gelabeld, maar alleen als het label er echt staat. Geen kerntreffer (een andere entiteit
    // of metriek met dezelfde waarde): dat is het raden van cijfercontrole (afgekorte campagnenamen,
    // "verlies van 70,8% IS"), geen bewijs; de waarde staat op het blad.
    if (t.oordeel === "verkeerd_gelabeld") {
      const af = t.afwijking ?? [];
      // Geen kerntreffer: een andere entiteit of metriek met dezelfde waarde. Bij een andere metriek is
      // dat het raden van cijfercontrole ("verlies van 70,8% IS"), maar een getal bij een GENOEMDE
      // entiteit dat van een andere entiteit is, is een fout: "De CPA van Beta was 356,84" (de
      // account-CPA). Herstel naar het feit van de genoemde entiteit.
      // Alleen als het feit zelf NIET genoemd is: noemt de regel de entiteit wel maar een andere
      // campagne ("All visitors" met het woord "Remarketing", ook een campagnenaam), dan is dat
      // het raden van de context, geen ander getal.
      const andereEntiteit = af.length === 1 && af[0] === "entiteit" && !!t.getal.metrieken && !!t.feit
        && t.getal.entiteiten.some((e) => e !== "account") && !t.getal.entiteiten.includes(t.feit.niveau === "account" ? "account" : t.feit.naam);
      if (!t.kern && !andereEntiteit) continue;
      if (af.includes("relatie") && !af.includes("richting")) {
        const r = expliciteRelatie(zin, lokaal.getal.start, lokaal.getal.eind);
        // Zonder labelwoord: een richting in de tijd bij een afstand tot het gemiddelde, een verschil
        // of een doel is wel een fout ("De CPA van Alfa steeg 86,0%": dat is de afstand tot het account).
        const tijdBijAfstand = r === null && !!t.feit && GEEN_TIJD.has(t.feit.relatie) && tijdrichtingBij(zin, lokaal.getal.start, lokaal.getal.eind);
        if (!tijdBijAfstand && (r === null || pastBijRelatie(t, r, blad))) { if (!af.includes("periode")) continue; }
      }
      // Een andere maand zonder dat de tekst een maand noemt: een getal uit de reeks ("van 87.691 naar").
      if (af.length === 1 && af[0] === "periode" && !t.getal.periodes) continue;
    }
    // Jury maandrun 19 december 2026, verbeterpunt 10: een getal in een zin over een week dat gelijk is aan een weekfeit van de
    // genoemde campagne (of van het account) is goed, ook als cijfercontrole het bij de maand zocht.
    if (NOEMT_WEEK.test(zin) && isWeekfeit(t.getal, blad)) continue;
    const regel: PoortRegel = t.oordeel === "niet_herleidbaar" ? "getal_buiten_blad"
      : t.afwijking?.length === 1 && t.afwijking[0] === "richting" ? "richting_mismatch" : "label_mismatch";
    const fid = (t.feit as BladFeit | undefined)?.id;
    z.toets.fouten.push({
      regel,
      getal: t.getal.tekst.trim(),
      feitId: fid,
      uitleg: regel === "getal_buiten_blad" ? "staat niet op het feitenblad" : `wijkt af in: ${(t.afwijking ?? []).join(", ")}`,
      ...(regel === "getal_buiten_blad" && context.bron && inBronZelfdeSoort(context.bron, t.getal, blad) ? { inBron: true } : {}),
    });
    const h = z.toets.herstel ? herstelGetal(lokaal, zin, blad, !t.kern && t.oordeel === "verkeerd_gelabeld") : null;
    // Twee getallen in één zin die naar hetzelfde feit hersteld zouden worden ("CPA 95,77 tegenover
    // het accountgemiddelde van 361,82"): dan weet de code niet welk getal wat was.
    if (h && z.toets.feiten.has(h.feitId)) z.toets.herstel = null;
    else if (h && z.toets.herstel) { z.toets.feiten.add(h.feitId); z.toets.herstel = [...z.toets.herstel, ...h.vervangingen]; }
    else z.toets.herstel = null;
  }

  for (const z of perZin) {
    const zin = tekst.slice(z.start, z.eind);
    // Het valutateken: een eigen vervanging, of binnen de vervanging van het getal waar het bij staat.
    for (const v of valutaFouten(zin, blad.valuta)) {
      z.toets.fouten.push(v.fout);
      if (!z.toets.herstel) continue;
      const getal = z.toets.herstel.find((h) => h.start < v.vervanging.eind && h.eind > v.vervanging.start);
      if (getal) getal.door = herstelValutaIn(getal.door, blad.valuta);
      else z.toets.herstel.push(v.vervanging);
    }
    for (const m of zin.matchAll(RESTVERWIJZING)) {
      z.toets.fouten.push({ regel: "onbekende_verwijzing", getal: m[0], uitleg: `{${m[1]}} staat niet op het feitenblad` });
      z.toets.herstel = null;
    }
    const rang = rangordeFout(zin, blad);
    if (rang) { z.toets.fouten.push(rang); z.toets.herstel = null; }
  }
  return perZin;
}

function pasToe(zin: string, vervangingen: Vervanging[]): string | null {
  const gesorteerd = [...vervangingen].sort((a, b) => b.start - a.start);
  for (let i = 1; i < gesorteerd.length; i++) if (gesorteerd[i].eind > gesorteerd[i - 1].start) return null;
  let uit = zin;
  for (const v of gesorteerd) uit = uit.slice(0, v.start) + v.door + uit.slice(v.eind);
  return uit;
}

function voegSamen(tekst: string, zinnen: Array<{ start: number; eind: number; door: string | null }>): string {
  // Elke zin met de scheiding erna; een weggevallen zin neemt zijn scheiding mee, maar een regeleinde
  // blijft staan (anders plakken twee regels aan elkaar).
  let uit = "";
  zinnen.forEach((z, i) => {
    const scheiding = tekst.slice(z.eind, i + 1 < zinnen.length ? zinnen[i + 1].start : tekst.length);
    if (z.door === null) {
      if (scheiding.includes("\n") && uit.length > 0) uit = uit.replace(/[ \t]+$/, "") + (uit.endsWith("\n") ? "" : "\n");
      return;
    }
    uit += z.door + scheiding;
  });
  return uit.replace(/\n{3,}/g, "\n\n").trim();
}

/** Toetst een tekst zin voor zin; herstelt wat kan en laat weg wat niet kan. */
export function toetsTekst(tekst: string, blad: FeitenBlad, context: TekstContext = {}): TekstUitslag {
  if (!tekst || !tekst.trim()) return { tekst: tekst ?? "", zinnen: [] };
  const eerste = toetsZinnen(tekst, blad, context);
  const uitBron = eerste.reduce((a, z) => a + z.toets.uitBron, 0);
  if (eerste.every((z) => z.toets.fouten.length === 0)) {
    return { tekst, zinnen: eerste.map((z) => ({ zin: tekst.slice(z.start, z.eind), uitkomst: "goed", fouten: [] })), uitBron };
  }
  // Ronde 1: herstellen waar het kan, weglaten waar het niet kan.
  const kandidaat = eerste.map((z) => {
    const zin = tekst.slice(z.start, z.eind);
    if (z.toets.fouten.length === 0) return { start: z.start, eind: z.eind, zin, door: zin as string | null, fouten: [] as PoortFout[], hersteld: false };
    const nieuw = z.toets.herstel && z.toets.herstel.length > 0 ? pasToe(zin, z.toets.herstel) : null;
    return { start: z.start, eind: z.eind, zin, door: nieuw, fouten: z.toets.fouten, hersteld: nieuw !== null };
  });
  // Ronde 2: de hele tekst opnieuw toetsen (een zin leest zijn entiteiten van de regel). Wat dan nog
  // faalt, valt weg; een herstel krijgt geen tweede herstel.
  const behouden = kandidaat.filter((z) => z.door !== null);
  const herstelTekst = voegSamen(tekst, kandidaat);
  const tweede = toetsZinnen(herstelTekst, blad, context);
  const zelfdeIndeling = tweede.length === behouden.length;
  const zinnen: ZinUitslag[] = [];
  let j = 0;
  const definitief = kandidaat.map((z) => {
    if (z.door === null) {
      zinnen.push({ zin: z.zin, uitkomst: "weg", fouten: z.fouten });
      return { ...z, door: null };
    }
    const na = zelfdeIndeling ? tweede[j++] : null;
    const naFouten = na ? na.toets.fouten : [];
    // Zonder gelijke indeling geen tweede oordeel: een herstelde zin telt dan niet als bewezen.
    const goedNa = na !== null && naFouten.length === 0;
    // Een zin die in ronde 1 al goed was, blijft goed.
    if (!z.hersteld) {
      zinnen.push({ zin: z.zin, uitkomst: "goed", fouten: [] });
      return z;
    }
    if (z.hersteld && goedNa) {
      zinnen.push({ zin: z.zin, uitkomst: "hersteld", nieuw: z.door, fouten: z.fouten });
      return z;
    }
    zinnen.push({ zin: z.zin, uitkomst: "weg", fouten: [...z.fouten, ...naFouten] });
    return { ...z, door: null };
  });
  return { tekst: voegSamen(tekst, definitief), zinnen, uitBron };
}

// ── De getallen van een bevinding ───────────────────────────────────────────

const METRIEK_UIT_NAAM: Array<[RegExp, Metriek]> = [
  [/roas/i, "roas"],
  [/\bcpa\b|cost.?per.?(?:conv|acq|lead)|kosten per (?:conversie|lead)/i, "cpa"],
  [/\bctr\b/i, "ctr"],
  [/\bcvr\b|conv\w*.?rate|conversieratio/i, "cvr"],
  [/\bcpc\b/i, "cpc"],
  [/\bcpm\b/i, "cpm"],
  [/\baov\b|waarde per conversie|value per conv/i, "aov"],
  [/budget.?lost|lost.?is.?\(?budget|is.?verlies.?budget/i, "is_budget"],
  [/rank.?lost|lost.?is.?\(?rank/i, "is_rang"],
  [/impression.?share|vertoningsaandeel|^is$/i, "is"],
  [/conv\w*.?value|revenue|omzet|conversiewaarde|^waarde$/i, "waarde"],
  [/conversi/i, "conversies"],
  [/click|klik/i, "klikken"],
  [/impress|vertoning/i, "vertoningen"],
  [/spend|\bcost|kosten|uitgave/i, "kosten"],
];

export function metriekUitNaam(naam: string): Metriek | null {
  for (const [re, m] of METRIEK_UIT_NAAM) if (re.test(naam)) return m;
  return null;
}

/**
 * Een metriek met een bepaling ervoor of erachter is een DEEL van die metriek, geen totaal: "Wasteful Spend", "Spend Share
 * AU", "Zero-Conversion Spend". Zo'n bevinding kreeg het accounttotaal als current_value (sop_insights, jury maandrun 18
 * december 2026: "Wasteful Spend" en "Spend Share AU" allebei met de kosten van het hele account).
 * Review 18 december 2026 (punt 8): een gemiddelde ("Avg. CPC", "Gemiddelde CPA") is GEEN deel: dat is de metriek zelf, en
 * die wordt gewoon tegen het blad gelegd. "Share" of "aandeel" alleen als aandeel van de kosten of het budget: impression
 * share is een eigen metriek (is).
 */
const DEELMETRIEK = /wast\w*|verspil\w*|zero|\bnon[- ]?\w*|niet[- ]?\w*conver\w*|zonder|\bper\s+(?:dag|week|product|sku)|\bwasted\b|\bleak\w*|\blek\w*/i;
const KOSTENAANDEEL = /(?:spend|cost|kosten|budget)\w*[\s-]*(?:share|aandeel)|(?:share|aandeel)\s+(?:of\s+|van\s+(?:de\s+|het\s+)?)?(?:spend|cost|kosten|budget)/i;
export const isDeelmetriek = (naam: string): boolean => (DEELMETRIEK.test(naam) || KOSTENAANDEEL.test(naam)) && !/lost|verlo|verlie/i.test(naam);

/**
 * De metriek waar een deel-metriek een deel van is: het laatste woord dat een metriek noemt ("Zero-Conversion Spend" is een
 * deel van de kosten, niet van de conversies). Bij een gewone metriek: metriekUitNaam.
 */
function basisMetriek(naam: string, deel: boolean): Metriek | null {
  if (!deel) return metriekUitNaam(naam);
  const woorden = naam.split(/[\s/()-]+/).filter(Boolean);
  for (let i = woorden.length - 1; i >= 0; i--) {
    const m = metriekUitNaam(woorden[i]);
    if (m) return m;
  }
  return null;
}

/**
 * Een naam bij entity_type "account" die een DEELVERZAMELING van het account aanduidt: een aantal ("166 ..."), een segment,
 * een staat of regio, producten, advertenties, groepen. "Conversietelling (leads en orders gemengd)" of "Geografische
 * Spreiding" gaan over het hele account: daar mag het accounttotaal staan (review 18 december 2026, punt 7). Een staat bij
 * naam ("Florida") is een regio van het blad als de regiorijen geladen zijn (entiteitVan); zonder regiorijen weet de code
 * het niet en blijft het getal staan.
 */
const DEELVERZAMELING = /^\s*\d|\(\s*\d|\b(?:segment\w*|staat|staten|states?|regio\w*|region\w*|provincie\w*|landen|countr\w*|product\w*|sku'?s?|artikel\w*|items?|advertentie\w*|ads?|ad\s*groups?|advertentiegroep\w*|groep\w*|categor\w*|catalog\w*|plaatsing\w*|placement\w*|zoekterm\w*|zoekwoord\w*|keywords?|campagnes?|campaigns?|apparaat|apparaten|devices?|doelgroep\w*|audiences?)\b/i;

/** De naam van het account zelf in een bevinding: leeg, "account", "het account", "Heel account", "Account totaal". */
const ACCOUNTNAAM = new RegExp(`^(?:(?:het|heel|hele|gehele|totale)\\s+)?account(?:\\s*(?:niveau|totaal|breed))?$|^(?:totaal|totaal\\s+account|accountniveau)$|^${GOOGLE_KLANT_ID_BRON}$`, "i");

/**
 * De entiteit van een bevinding op het blad. Jury maandrun 18 december 2026 (cijferpoort.ts, de opslag): entity_type
 * "account" met als entity_name een staat, een productgroep of "<n> niet-converterende advertenties" werd hier altijd het
 * account, en toetsBevindingGetallen zette dan de kosten van het hele account als current_value bij die staat. Nu: eerst de naam in
 * het register; alleen een lege naam of de naam van het account zelf is het account; een andere naam die het blad niet
 * kent, is geen entiteit (null: niets te toetsen).
 */
function entiteitVan(f: Pick<Finding, "entity_type" | "entity_name">, blad: FeitenBlad): { niveau: Niveau; naam: string } | null {
  const naam = String(f.entity_name ?? "").trim();
  if (f.entity_type === "account" && (!naam || ACCOUNTNAAM.test(naam))) return { niveau: "account", naam: "account" };
  if (!naam) return null;
  for (const [kandidaat, niveau] of blad.register.entiteiten) {
    if (kandidaat.toLowerCase() === naam.toLowerCase()) return { niveau, naam: kandidaat };
  }
  // Een land onder zijn volle naam ("United States") staat op het blad als zijn code (review 11 december): anders werd
  // het een onbekend object en vielen de kloppende cijfers van het enige land weg als "accountcijfer bij een object".
  const code = LANDNAMEN[naam.toLowerCase()];
  if (code && blad.register.entiteiten.get(code) === "land") return { niveau: "land", naam: code };
  return null;
}

/** Volle landnamen zoals een model ze schrijft, naar de code op het blad. */
const LANDNAMEN: Record<string, string> = {
  "united states": "US", "united states of america": "US", "usa": "US", "verenigde staten": "US", "vs": "US",
  "canada": "CA", "australia": "AU", "australië": "AU", "united kingdom": "GB", "verenigd koninkrijk": "GB", "uk": "GB",
  "netherlands": "NL", "nederland": "NL", "belgium": "BE", "belgië": "BE", "germany": "DE", "duitsland": "DE",
  "france": "FR", "frankrijk": "FR",
};

const gelijk = (a: number, b: number, tol: number) => Math.abs(a - b) <= Math.max(tol, Math.abs(b) * 0.001);

export interface BevindingHerstel {
  bevinding: Finding;
  /** Wat er veranderd is, leesbaar. */
  wijzigingen: string[];
}

/** De ene vergelijking die een tekst noemt ("jaar op jaar"), of null bij geen of meer dan één. */
function genoemdeRelatie(tekst: string): Relatie | null {
  const gevonden = new Set<Relatie>();
  for (const [re, r] of EXPLICIETE_RELATIE) {
    re.lastIndex = 0;
    if (re.test(tekst)) gevonden.add(r);
    re.lastIndex = 0;
  }
  return gevonden.size === 1 ? [...gevonden][0] : null;
}

/** De decimalen van een getal zoals het in de JSON stond (-58 heeft er 0, -95.82 twee). */
function decimalenVan(w: number): number {
  const t = String(w);
  const i = t.indexOf(".");
  return i < 0 || /e/i.test(t) ? 0 : t.length - i - 1;
}

/**
 * De getallen van een bevinding (current_value, previous_value, change_pct) tegen het blad. De
 * verandering rekent de code (#29: dezelfde ROAS-daling stond er als -95,7, -95,82 en -95,8).
 * Een change_pct die niet precies bij een vergelijking van die entiteit en metriek hoort, wordt het
 * feit dat er het dichtst bij ligt: binnen de afronding van het geschreven getal (-58 is jaar op
 * jaar -58,4, niet maand op maand -95,7), of anders een slip van hooguit MAX_HERSTEL_AFWIJKING. Noemt
 * de oorzaak of de metriek een vergelijking ("jaar op jaar"), dan alleen een feit met die relatie.
 * Past er niets, dan blijven change_pct en previous_value leeg: nooit stil een ander label.
 * Een entiteit of metriek die het blad niet kent, blijft ongemoeid: dan valt er niets te toetsen.
 */
/**
 * Een accounttotaal van de focusmaand (kosten, conversies, waarde, klikken, vertoningen) als current_value van iets dat niet
 * het account zelf is: een object ("166 Niet-converterende advertenties", "Shopping Product Catalogus") of een deel van een
 * metriek ("Wasteful Spend" op het account). Zo schreef het model op 18 december de kosten van het hele account bij die
 * objecten in sop_insights. Niet als het eigen cijfer van het object even groot is (een account met één campagne).
 */
function accounttotaalOpAnder(bevinding: Finding, blad: FeitenBlad, deel: boolean): BladFeit | null {
  const w = bevinding.current_value;
  if (typeof w !== "number" || !Number.isFinite(w) || w === 0) return null;
  // Alleen het totaal van de EIGEN metriek (review 18 december 2026, punt 7): een ROAS van 80,59 bij een campagne is geen
  // accounttotaal omdat het account 80,59 conversies had.
  const eigen = basisMetriek(String(bevinding.metric ?? ""), deel);
  if (!eigen || !TOTAAL_METRIEKEN.has(eigen)) return null;
  const naam = String(bevinding.entity_name ?? "").trim();
  const hetAccount = bevinding.entity_type === "account" && (!naam || ACCOUNTNAAM.test(naam));
  if (hetAccount && !deel) return null;
  const ent = hetAccount ? null : entiteitVan(bevinding, blad);
  // Een naam bij het account die het blad niet kent: alleen bij een deelverzameling of een deel-metriek is het totaal fout.
  if (!hetAccount && !ent && bevinding.entity_type === "account" && !deel && !DEELVERZAMELING.test(naam)) return null;
  const totaal = blad.feiten.find((f) => f.niveau === "account" && f.relatie === "waarde" && !f.basis && f.periode === blad.focusMaand
    && f.metriek === eigen && gelijk(w, f.waarde, 0.01));
  if (!totaal) return null;
  if (ent && zoekFeiten(blad, { ...ent, metriek: totaal.metriek, relatie: "waarde", periode: blad.focusMaand, campagne: ent.niveau === "account" ? undefined : null }).some((f) => gelijk(f.waarde, w, 0.01))) return null;
  return totaal;
}

export function toetsBevindingGetallen(bevinding: Finding, blad: FeitenBlad): BevindingHerstel {
  const metriekNaam = String(bevinding.metric ?? "");
  const deel = isDeelmetriek(metriekNaam);
  // Jury maandrun 18 december 2026 (de opslag): nooit het accounttotaal op een andere entiteit of op een deel-metriek.
  const totaalOpAnder = accounttotaalOpAnder(bevinding, blad, deel);
  if (totaalOpAnder) {
    return {
      bevinding: { ...bevinding, current_value: null, previous_value: null, change_pct: null },
      wijzigingen: [`current_value ${bevinding.current_value} -> leeg (het accounttotaal {${totaalOpAnder.id}} bij "${bevinding.entity_name}" / ${metriekNaam})`],
    };
  }
  // "Wasteful Spend" is een deel van de kosten, geen kostencijfer: niets om tegen het blad te leggen.
  const metriek = deel ? null : metriekUitNaam(metriekNaam);
  const ent = entiteitVan(bevinding, blad);
  if (!metriek || !ent) return { bevinding, wijzigingen: [] };
  const focus = blad.focusMaand;
  const campagne = ent.niveau === "account" ? undefined : null;
  const nu = zoekFeiten(blad, { ...ent, metriek, relatie: "waarde", periode: focus, campagne }).filter((f) => !f.basis)[0];
  const uit: Finding = { ...bevinding };
  const wijzigingen: string[] = [];
  const procent = PROCENT_METRIEK.has(metriek);
  // Een procentmetriek staat in een bevinding als fractie (0,0079) of als procent (0,79); bij een CVR
  // onder 1% zegt de grootte dat niet, dus de schaal die het dichtst bij het feit ligt.
  const schaal = (v: number) => {
    if (!procent || !nu || v === 0 || nu.waarde === 0) return 1;
    const alsProcent = Math.abs(Math.log(Math.abs(v) / Math.abs(nu.waarde)));
    const alsFractie = Math.abs(Math.log(Math.abs(v) / (Math.abs(nu.waarde) / 100)));
    return alsFractie < alsProcent ? 0.01 : 1;
  };
  if (nu && typeof uit.current_value === "number") {
    const s = schaal(uit.current_value);
    if (!gelijk(uit.current_value, nu.waarde * s, 0.0051 * s)) {
      wijzigingen.push(`current_value ${uit.current_value} -> ${Math.round(nu.waarde * s * 1e4) / 1e4} ({${nu.id}})`);
      uit.current_value = Math.round(nu.waarde * s * 1e4) / 1e4;
    }
  }
  if (typeof uit.change_pct === "number") {
    const cp = uit.change_pct;
    // Noemt de oorzaak of de metriek de vergelijking, dan telt alleen die.
    const genoemd = genoemdeRelatie(`${bevinding.metric ?? ""} ${typeof bevinding.cause === "string" ? bevinding.cause : ""}`);
    const vergelijkingen = blad.feiten.filter((f) => f.niveau === ent.niveau && f.naam.toLowerCase() === ent.naam.toLowerCase()
      && (ent.niveau === "account" || !f.campagne) && f.metriek === metriek && f.periode === focus && VERANDERING.has(f.relatie)
      && f.status !== "afgekapt" && (genoemd === null || f.relatie === genoemd));
    if (!vergelijkingen.some((f) => gelijk(cp, f.waarde, 0.051))) {
      const marge = 0.5 * 10 ** -decimalenVan(cp) + 1e-9;
      const afstand = (f: BladFeit) => Math.abs(cp - f.waarde);
      const beste = [...vergelijkingen].sort((a, b) => afstand(a) - afstand(b))[0];
      const past = beste && (afstand(beste) <= marge || afstand(beste) / Math.max(Math.abs(beste.waarde), 1e-9) <= MAX_HERSTEL_AFWIJKING);
      if (past) {
        const basisMaand = beste.relatie === "mom" ? blad.vorigeMaand : beste.relatie === "yoy" ? blad.jaarEerder : null;
        const vorig = basisMaand ? zoekFeiten(blad, { ...ent, metriek, relatie: "waarde", periode: basisMaand, campagne }).filter((f) => !f.basis)[0] : undefined;
        const s = typeof bevinding.current_value === "number" ? schaal(bevinding.current_value) : 1;
        const label = beste.relatie === "mom" ? "maand op maand" : beste.relatie === "yoy" ? "jaar op jaar" : beste.relatie;
        wijzigingen.push(`change_pct ${cp} -> ${Math.round(beste.waarde * 10) / 10} ({${beste.id}}, ${label})`);
        uit.change_pct = Math.round(beste.waarde * 10) / 10;
        // Alleen bij een verandering in de tijd is er een vorige waarde; bij een afstand blijft hij staan.
        if (basisMaand) uit.previous_value = vorig ? Math.round(vorig.waarde * s * 1e4) / 1e4 : null;
      } else {
        wijzigingen.push(`change_pct ${cp} -> leeg (geen vergelijking op het blad die erbij past)`);
        uit.change_pct = null;
        uit.previous_value = null;
      }
    }
  }
  return { bevinding: uit, wijzigingen };
}

// ── Een hele stap ───────────────────────────────────────────────────────────

export const EFFECT_ONBEKEND = "Effect niet te kwantificeren uit de data.";

export interface VeldTelling { zinnen: number; hersteld: number; weg: number }

export interface StapPoortRapport {
  stap: number;
  naam: string;
  zinnen: number;
  hersteld: number;
  weg: number;
  /** Getallen die niet op het blad staan maar wel in de eigen rijen van de stap, bij een naam uit de zin: gebleven. */
  uitBron: number;
  /**
   * De poort haalde te veel getallen weg die wel in de eigen rijen van de stap staan (poortfoutVan): dan mist het blad een
   * bron van deze stap, en is "weg" geen oordeel over het model. Null: geen poortfout.
   */
  poortfout: string | null;
  /** Apart voor de kern: het verslag, de conclusie en de acties van de stap. */
  verslag: VeldTelling;
  conclusie: VeldTelling;
  acties: { voor: number; na: number };
  fouten: Array<PoortFout & { zin: string; uitkomst: ZinUitslag["uitkomst"] }>;
  bevindingen: string[];
}

function telling(u: TekstUitslag): VeldTelling {
  return { zinnen: u.zinnen.length, hersteld: u.zinnen.filter((z) => z.uitkomst === "hersteld").length, weg: u.zinnen.filter((z) => z.uitkomst === "weg").length };
}

/**
 * Waar de oorzaak van een bevinding over gaat: de entiteit als het blad hem kent, anders het object (een advertentie, een
 * product) waarvan de getallen geen accountcijfers zijn (fout c van 11 december). Ook gebruikt door
 * scripts/cijfercontrole/poort-op-bestand.ts, zodat de proef op een opgeslagen run dezelfde context meegeeft als de route.
 */
export function contextVanBevinding(f: Pick<Finding, "entity_type" | "entity_name">, blad: FeitenBlad): TekstContext {
  const e = entiteitVan(f, blad);
  if (e) return { entiteiten: [e.naam] };
  const naam = String(f.entity_name ?? "").trim();
  // Ook bij entity_type "account": een naam die het blad niet kent (een staat) is een object, geen account.
  return naam ? { object: naam } : {};
}

/** Waar een actie over gaat: haar campagne als het blad die kent. */
export function contextVanActie(campagne: unknown, blad: FeitenBlad): TekstContext {
  const naam = typeof campagne === "string" ? campagne.trim() : "";
  const bekend = naam ? [...blad.register.entiteiten.keys()].find((k) => k.toLowerCase() === naam.toLowerCase()) : undefined;
  return bekend ? { entiteiten: [bekend] } : {};
}

/** Hoeveel weggehaalde getallen buiten het blad er minstens zijn voor een poortfout: daaronder zegt het aandeel niets. */
export const MIN_BUITEN_BLAD_POORTFOUT = 5;
/**
 * Staat meer dan dit deel van de weggehaalde getallen buiten het blad wel in de eigen rijen van de stap, dan is dat een
 * poortfout (jury maandrun 18 december 2026, verbeterpunt 8: "meer dan 20% getal_buiten_blad bij getallen die wel in de
 * bronrijen staan"). Herkomst van 20%: de jury; eigen afleiding van het minimum (MIN_BUITEN_BLAD_POORTFOUT).
 */
export const MAX_AANDEEL_BUITEN_BLAD_IN_BRON = 0.2;

/** De poortfout van een stap, of null (zie MAX_AANDEEL_BUITEN_BLAD_IN_BRON). */
export function poortfoutVan(stap: number, fouten: ReadonlyArray<PoortFout & { uitkomst: ZinUitslag["uitkomst"] }>): string | null {
  const weg = fouten.filter((f) => f.regel === "getal_buiten_blad" && f.uitkomst === "weg");
  const inBron = weg.filter((f) => f.inBron).length;
  if (weg.length < MIN_BUITEN_BLAD_POORTFOUT || inBron / weg.length <= MAX_AANDEEL_BUITEN_BLAD_IN_BRON) return null;
  return `stap ${stap}: ${inBron} van de ${weg.length} weggehaalde getallen buiten het blad staan wel in de eigen rijen van de stap (meer dan ${Math.round(MAX_AANDEEL_BUITEN_BLAD_IN_BRON * 100)}%): het blad mist een bron van deze stap`;
}

/**
 * De cijferpoort op een geparste stap: alle tekstvelden zin voor zin, en de getallen van de bevindingen. `bron`: de eigen
 * rijen van de stap (zijn prompt zonder modeltekst), zie maakBronIndex. Weggelaten: alleen het blad.
 */
export function pasCijferpoortToe(stap: ParsedStepOutput, blad: FeitenBlad, opts: { bron?: string | null } = {}): { stap: ParsedStepOutput; rapport: StapPoortRapport } {
  const uitslagen: TekstUitslag[] = [];
  const bron = opts.bron && opts.bron.trim() ? maakBronIndex(opts.bron) : undefined;
  const toets = (t: string, context: TekstContext = {}) => { const u = toetsTekst(t, blad, bron ? { ...context, bron } : context); uitslagen.push(u); return u; };
  const entiteitVanBevinding = (f: Finding): TekstContext => contextVanBevinding(f, blad);
  const entiteitVanActie = (campagne: unknown): TekstContext => contextVanActie(campagne, blad);

  const verslag = toets(stap.narrative ?? "");
  const conclusie = toets(stap.step_conclusion ?? "");
  const log_entries = (stap.log_entries ?? []).map((l) => toets(l).tekst).filter((l) => l.trim().length > 0);
  const bevindingRegels: string[] = [];
  const bevinding = (f: Finding): Finding => {
    const cause = typeof f.cause === "string" && f.cause.trim() ? toets(f.cause, entiteitVanBevinding(f)).tekst : f.cause;
    const h = toetsBevindingGetallen({ ...f, cause: cause && cause.trim() ? cause : null }, blad);
    for (const w of h.wijzigingen) bevindingRegels.push(`${f.entity_name} / ${f.metric}: ${w}`);
    return h.bevinding;
  };
  const findings = (stap.findings ?? []).map(bevinding);
  const displayFindings = stap.displayFindings?.map(bevinding);
  const actions = (stap.actions ?? []).flatMap((a) => {
    const context = entiteitVanActie((a as { campagne?: unknown }).campagne);
    const actie = toets(a.actie, context).tekst;
    if (!actie.trim()) return [];
    const impact = toets(a.verwachte_impact ?? "", context).tekst;
    return [{ ...a, actie, verwachte_impact: impact.trim() ? impact : EFFECT_ONBEKEND }];
  });

  const fouten: StapPoortRapport["fouten"] = uitslagen.flatMap((u) => u.zinnen.flatMap((z) => z.fouten.map((f) => ({ ...f, zin: z.zin, uitkomst: z.uitkomst }))));
  const alle = uitslagen.flatMap((u) => u.zinnen);
  return {
    stap: {
      ...stap,
      narrative: verslag.tekst,
      // Leeg als alles wegviel: de weergave valt terug op het verslag. Poorttaal ("de cijferpoort ...")
      // hoort in quality_gate_monthly_v2, niet in het rapport en niet in de context van de volgende stap.
      step_conclusion: conclusie.tekst.trim() ? conclusie.tekst : "",
      log_entries,
      findings,
      ...(displayFindings ? { displayFindings } : {}),
      actions,
    },
    rapport: {
      stap: stap.stepNumber,
      naam: stap.stepName,
      zinnen: alle.length,
      hersteld: alle.filter((z) => z.uitkomst === "hersteld").length,
      weg: alle.filter((z) => z.uitkomst === "weg").length,
      uitBron: uitslagen.reduce((a, u) => a + (u.uitBron ?? 0), 0),
      poortfout: poortfoutVan(stap.stepNumber, fouten),
      verslag: telling(verslag),
      conclusie: telling(conclusie),
      acties: { voor: (stap.actions ?? []).length, na: actions.length },
      fouten,
      bevindingen: bevindingRegels,
    },
  };
}

/** De stap terug als JSON, in de vorm waarin de route een stap opslaat. */
export function stapAlsUitvoer(stap: ParsedStepOutput): string {
  return JSON.stringify({
    narrative: stap.narrative,
    log_entries: stap.log_entries,
    top_3_findings: stap.findings,
    status: stap.status,
    actions: stap.actions,
    step_conclusion: stap.step_conclusion,
  }, null, 2);
}

// ── De kern ─────────────────────────────────────────────────────────────────

/** Valt meer dan dit deel van de zinnen van de synthese weg, dan is de kern niet te redden. */
export const KERN_MAX_AANDEEL_WEG = 0.5;
/** Minder geldige acties dan dit (na de poort) is een kernfout (ontwerp 6.2). */
export const KERN_MIN_ACTIES = 3;

export interface KernOordeel {
  teRedden: boolean;
  redenen: string[];
}

/**
 * Is er na de cijferpoort nog iets om te leveren? De kern is de synthese (stap 13: verslag en
 * conclusie) en de acties waaruit de eindaanbevelingen komen. Weg is: meer dan de helft van het
 * verslag van de synthese, de hele conclusie van de synthese, of minder dan KERN_MIN_ACTIES geldige
 * acties over (ontwerp 6.2). Gaf het model er zelf minder, dan is de ondergrens wat het gaf: dan
 * mag de poort er geen meer weghalen.
 */
export function beoordeelKern(opts: { synthese: StapPoortRapport | null; stappen: readonly StapPoortRapport[] }): KernOordeel {
  const redenen: string[] = [];
  const s = opts.synthese;
  if (s) {
    if (s.verslag.zinnen > 0 && s.verslag.weg / s.verslag.zinnen > KERN_MAX_AANDEEL_WEG) {
      redenen.push(`synthese: ${s.verslag.weg} van de ${s.verslag.zinnen} zinnen weggelaten`);
    }
    if (s.conclusie.zinnen > 0 && s.conclusie.weg === s.conclusie.zinnen) redenen.push("synthese: de conclusie viel helemaal weg");
  }
  const voor = opts.stappen.reduce((a, r) => a + r.acties.voor, 0);
  const na = opts.stappen.reduce((a, r) => a + r.acties.na, 0);
  const ondergrens = Math.min(KERN_MIN_ACTIES, voor);
  if (voor > 0 && na < ondergrens) {
    redenen.push(na === 0 ? `acties: alle ${voor} acties weggelaten` : `acties: ${na} van de ${voor} acties over, minder dan ${ondergrens}`);
  }
  return { teRedden: redenen.length === 0, redenen };
}

/** Voor de kwaliteitspoort en het beheer: per stap de tellingen en de eerste fouten. */
export function cijferpoortSamenvatting(rapporten: readonly StapPoortRapport[], kern: KernOordeel): Record<string, unknown> {
  return {
    kern,
    zinnen: rapporten.reduce((a, r) => a + r.zinnen, 0),
    hersteld: rapporten.reduce((a, r) => a + r.hersteld, 0),
    weg: rapporten.reduce((a, r) => a + r.weg, 0),
    uitBron: rapporten.reduce((a, r) => a + (r.uitBron ?? 0), 0),
    poortfouten: rapporten.map((r) => r.poortfout).filter((p): p is string => !!p),
    stappen: rapporten.map((r) => ({
      stap: r.stap, naam: r.naam, zinnen: r.zinnen, hersteld: r.hersteld, weg: r.weg, acties: r.acties, uitBron: r.uitBron ?? 0, poortfout: r.poortfout ?? null,
      fouten: r.fouten.slice(0, 12).map((f) => ({ regel: f.regel, getal: f.getal, uitleg: f.uitleg, uitkomst: f.uitkomst, zin: f.zin.slice(0, 240) })),
      bevindingen: r.bevindingen.slice(0, 12),
    })),
  };
}
