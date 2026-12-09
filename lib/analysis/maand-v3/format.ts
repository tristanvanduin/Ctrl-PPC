// HET FORMAT van de maandanalyse (blok B2; ontwerp fase 1, onderdeel 4): bovenaan een samenvatting
// van hooguit tien regels en 3 tot 5 acties in een vaste vorm (campagne, ingreep, waarom, verwacht
// effect, risico, wanneer), daarna de vragen aan de klant, wat we niet konden zien, en de diagnoses;
// de stappen staan eronder als bijlage.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de run van 8 december stond de belangrijkste informatie verspreid over dertien stappen en vijf
// herhalingen (Recommendations, Tasks, Route-to-task, Hypotheses, Execution detail), zonder wanneer of
// risico, en de twee grootste verliesposten (35% van de kosten) stonden nergens (#40, jury 4.10). Wat
// de code zeker weet (de diagnoses, de verliesposten, de aannames), staat nu bovenaan, uit code; de
// acties komen uit de stapacties die de synthese koos (lib/analysis/maand-aanbevelingen.ts), aangevuld
// met de kandidaat-acties van de detectoren als er minder dan drie zijn, of als de meting rood is en
// geen actie haar noemt.
//
// Alles hier is code: het staat tussen de merktekens van berekendBovenaan (lib/analysis/maandrapport.ts),
// zodat de evaluatieset alleen modeltekst scoort.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__format_test.ts.

import { MAX_SAMENVATTING_REGELS } from "@/lib/analysis/maandrapport";
import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import type { FinalSopRecommendation } from "@/lib/analysis/monthly-structured";
import { vulVerwijzingenIn } from "./feit-render";
import type { FeitenBlad } from "./feitenblad";
import type { Diagnose, KandidaatActie } from "./diagnose-types";
import { UITKOMST_LABEL } from "./diagnose";

export const ACTIES_KOP = "## Acties";
export const VRAGEN_KOP = "## Vragen aan de klant";
export const NIET_GEZIEN_KOP = "## Wat we niet konden zien";
export const DIAGNOSES_KOP = "## Bijlage: diagnoses uit de data";
export const STAPPEN_KOP = "## Bijlage: de stappen";
export const MIN_ACTIES = 3;
export const MAX_ACTIES = 5;

export interface Actierij {
  campagne: string;
  ingreep: string;
  waarom: string;
  verwachtEffect: string;
  risico: string;
  wanneer: string;
  /** "stap 7" of "diagnose D3": waar de actie vandaan komt (bijlage). */
  bron: string;
}

type Aanbeveling = FinalSopRecommendation & { bronstap?: number };

const ERNST: Record<Diagnose["uitkomst"], number> = { rood: 0, oranje: 1, groen: 2, niet_beoordeeld: 3 };
const kort = (t: string, max = 160) => { const z = t.replace(/\s+/g, " ").trim(); return z.length > max ? `${z.slice(0, max - 1).trimEnd()}…` : z; };
const cel = (t: string) => kort(t, 260).replace(/\|/g, "/");
const eersteZin = (t: string) => (t.split(/(?<=[.!?])\s+/)[0] ?? t).trim();
const gelijk = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** De diagnose die het best uitlegt waarom een actie op dit object nodig is. */
function diagnoseVoor(object: string, diagnoses: readonly Diagnose[]): Diagnose | null {
  const meting = object === MEETOBJECT || /conversiemeting/i.test(object);
  const kandidaten = diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld" && d.uitkomst !== "groen"
    && (meting ? d.detector === "meting" : (d.campagnes ?? []).some((c) => gelijk(c, object))));
  return [...kandidaten].sort((a, b) => ERNST[a.uitkomst] - ERNST[b.uitkomst])[0] ?? null;
}

// Waardebieden en ROAS-doelen bij een rode meting (A-01, A-06): die actie stuurt op een getal dat niet klopt.
const WAARDEBIEDEN = /\b(?:t\s?roas|doel-?roas|roas-?doel|target roas|maximali[sz]e conversion value|max\.? conversiewaarde|waardebieden|value-based bidding)\b/i;

export interface ActieKeuze {
  rijen: Actierij[];
  /** Wat er met elke aanbeveling en kandidaat gebeurde (bijlage). */
  lot: string[];
}

/**
 * De 3 tot 5 acties: eerst de aanbevelingen uit de stapacties (de synthese koos ze), dan de
 * kandidaat-acties van de detectoren, op prioriteit. Een kandidaat met prioriteit 1 (de meting) gaat
 * altijd voor als geen aanbeveling haar al dekt; een onbesproken verliespost gaat mee als er ruimte is.
 */
export function kiesActies(opts: {
  aanbevelingen: readonly Aanbeveling[];
  diagnoses: readonly Diagnose[];
  onbesprokenVerliesposten?: readonly string[];
}): ActieKeuze {
  const lot: string[] = [];
  const metingRood = opts.diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood");
  const rijen: Actierij[] = [];
  for (const a of opts.aanbevelingen) {
    if (metingRood && WAARDEBIEDEN.test(a.handeling)) { lot.push(`"${kort(a.handeling, 80)}": weg, waardebieden terwijl de meting rood is (A-01)`); continue; }
    const d = diagnoseVoor(a.object, opts.diagnoses);
    const k = d?.gevolgen.kandidaatActies.find((x) => gelijk(x.object, a.object));
    rijen.push({
      campagne: a.object,
      ingreep: a.handeling,
      waarom: d ? d.label : a.beslisregel,
      verwachtEffect: a.doel,
      risico: a.risico,
      wanneer: k?.wanneer ?? eersteZin(a.voorwaarde),
      bron: a.bronstap ? `stap ${a.bronstap}${d ? `, ${d.id}` : ""}` : d ? d.id : "stapacties",
    });
  }
  const kandidaten = opts.diagnoses
    .flatMap((d) => d.gevolgen.kandidaatActies.map((k) => ({ d, k })))
    .sort((x, y) => x.k.prioriteit - y.k.prioriteit);
  const gedekt = (k: KandidaatActie) => rijen.some((r) => gelijk(r.campagne, k.object) || (k.object.startsWith("Conversiemeting") && /conversiemeting/i.test(r.campagne)));
  const naarRij = (d: Diagnose, k: KandidaatActie): Actierij => ({ campagne: k.object, ingreep: k.ingreep, waarom: d.label, verwachtEffect: k.verwachtEffect, risico: k.risico, wanneer: k.wanneer, bron: `diagnose ${d.id}` });
  // De meting eerst, ook als de stappen haar niet als actie gaven (A-01: eerste bevinding is de meting).
  for (const { d, k } of kandidaten.filter((x) => x.k.prioriteit === 1)) {
    if (gedekt(k)) continue;
    rijen.unshift(naarRij(d, k));
    lot.push(`${d.id} "${k.object}": toegevoegd bovenaan (prioriteit 1)`);
  }
  // Een verliespost die geen stap noemt (#40), daarna aanvullen tot het minimum.
  const onbesproken = new Set((opts.onbesprokenVerliesposten ?? []).map((n) => n.toLowerCase()));
  for (const { d, k } of kandidaten) {
    if (gedekt(k) || k.prioriteit === 1) continue;
    const verplicht = d.detector === "verlies" && onbesproken.has(k.object.toLowerCase());
    if (!verplicht && rijen.length >= MIN_ACTIES) continue;
    if (rijen.length >= MAX_ACTIES) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties`); continue; }
    rijen.push(naarRij(d, k));
    lot.push(`${d.id} "${k.object}": toegevoegd${verplicht ? " (verliespost die geen stap noemt)" : " (aanvulling tot het minimum)"}`);
  }
  if (rijen.length > MAX_ACTIES) {
    for (const r of rijen.slice(MAX_ACTIES)) lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): niet opgenomen, al ${MAX_ACTIES} acties`);
  }
  return { rijen: rijen.slice(0, MAX_ACTIES), lot };
}

export function actieTabel(rijen: readonly Actierij[]): string {
  if (rijen.length === 0) return `${ACTIES_KOP}\n\nGeen actie die de data draagt.`;
  return [
    ACTIES_KOP, "",
    "| # | Campagne | Ingreep | Waarom | Verwacht effect | Risico | Wanneer |",
    "|---|---|---|---|---|---|---|",
    ...rijen.map((r, i) => `| ${i + 1} | ${cel(r.campagne)} | ${cel(r.ingreep)} | ${cel(r.waarom)} | ${cel(r.verwachtEffect)} | ${cel(r.risico)} | ${cel(r.wanneer)} |`),
  ].join("\n");
}

/**
 * De volgorde van "wat speelt" (expertregels G-05): eerst de meting, dan de verliesposten, dan wat de
 * beweging verklaart (mix, breuk of schommeling, aanbod, seizoen), dan budget en wijzigingen.
 */
const VOLGORDE: Diagnose["detector"][] = ["meting", "verlies", "mix", "breuk", "aanbod", "seizoen", "budget", "wijzigingen"];

/** De regels "wat speelt" voor de samenvatting: wat rood of oranje is, plus de schommeling en de mix. */
export function speeltRegels(diagnoses: readonly Diagnose[], onbesproken: readonly string[], max: number): string[] {
  const telt = (d: Diagnose) => d.uitkomst === "rood" || d.uitkomst === "oranje" || ((d.detector === "breuk" || d.detector === "mix") && d.uitkomst === "groen");
  const regels: string[] = [];
  for (const detector of VOLGORDE) {
    const lijst = diagnoses.filter((d) => d.detector === detector && telt(d));
    if (lijst.length === 0) continue;
    if (detector === "verlies") {
      // Eén regel voor alle verliesposten, met de posten die geen stap bespreekt erbij (#40).
      const namen = lijst.flatMap((d) => d.campagnes ?? []);
      const stil = namen.filter((n) => onbesproken.some((o) => o.toLowerCase() === n.toLowerCase()));
      regels.push(`- Verliesposten (een groot deel van de kosten tegen veel hogere kosten per conversie): ${namen.join(", ")}${stil.length > 0 ? `; geen stap bespreekt ${stil.join(", ")}` : ""}.`);
      continue;
    }
    for (const d of [...lijst].sort((a, b) => ERNST[a.uitkomst] - ERNST[b.uitkomst])) {
      regels.push(`- ${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}${d.campagnes && d.campagnes.length > 0 ? ` (${d.campagnes.slice(0, 3).join(", ")})` : ""}.`);
    }
  }
  return regels.slice(0, Math.max(0, max));
}

export interface KlantFormatInvoer {
  /** De regels met cijfers van bouwSamenvatting (zonder de acties); de kop eraf. */
  cijferregels: readonly string[];
  diagnoses: readonly Diagnose[];
  acties: ActieKeuze;
  onbesprokenVerliesposten: readonly string[];
  blad: FeitenBlad;
}

/** Samenvatting (hooguit tien regels), acties, vragen, wat we niet zagen, en de diagnoses als bijlage. */
export function renderKlantFormat(invoer: KlantFormatInvoer): string {
  const aannames = invoer.diagnoses.filter((d) => d.aanname).map((d) => `- Aanname: ${d.aanname}`);
  const cijfers = invoer.cijferregels.slice(0, 4);
  const ruimte = MAX_SAMENVATTING_REGELS - cijfers.length - Math.min(aannames.length, 2);
  const samenvatting = [
    "## Samenvatting", "",
    ...cijfers,
    ...speeltRegels(invoer.diagnoses, invoer.onbesprokenVerliesposten, ruimte),
    ...aannames.slice(0, 2),
  ].slice(0, MAX_SAMENVATTING_REGELS + 2);

  const vragen = [...new Set(invoer.diagnoses.flatMap((d) => d.gevolgen.vragen))].slice(0, 6);
  const nietGezien = invoer.diagnoses.filter((d) => d.uitkomst === "niet_beoordeeld" && d.redenNietBeoordeeld && !d.aanname);
  const tekst = (t: string) => vulVerwijzingenIn(t, invoer.blad).tekst;
  const bijlage = [
    DIAGNOSES_KOP, "",
    "| Id | Regel | Oordeel | Diagnose | Onderbouwing |",
    "|---|---|---|---|---|",
    ...invoer.diagnoses.map((d) => `| ${d.id} | ${d.regel} | ${UITKOMST_LABEL[d.uitkomst]} | ${cel(d.label)} | ${tekst(d.uitkomst === "niet_beoordeeld" ? d.redenNietBeoordeeld ?? "" : d.toelichting).replace(/\|/g, "/").replace(/\s+/g, " ").trim()} |`),
    ...(invoer.acties.lot.length > 0 ? ["", "Keuze van de acties:", ...invoer.acties.lot.map((l) => `- ${l}`)] : []),
  ];
  return [
    samenvatting.join("\n"),
    actieTabel(invoer.acties.rijen),
    vragen.length > 0 ? [VRAGEN_KOP, "", ...vragen.map((q, i) => `${i + 1}. ${q}`)].join("\n") : "",
    nietGezien.length > 0 ? [NIET_GEZIEN_KOP, "", ...nietGezien.map((d) => `- ${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}: ${d.redenNietBeoordeeld}`)].join("\n") : "",
    bijlage.join("\n"),
  ].filter(Boolean).join("\n\n");
}
