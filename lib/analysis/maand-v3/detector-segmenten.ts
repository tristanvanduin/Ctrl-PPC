// SEGMENTEN ALS EIGEN DIAGNOSE (jury maandrun 19 december 2026, verbeterpunt 10).
//
// De webshop met meubels: "Apparaat en dagdeel elk met een conclusie" (mobiel droeg ruim twee derde van de kosten tegen een
// duidelijk lagere ROAS dan desktop). Stap 10 schreef er wel over, maar de diagnose had geen rij voor apparaten, en zonder rij kwam er geen conclusie
// of een te stellige (een forse bodcorrectie op mobiel, bij een handvol verkopen per apparaat: de eindoordelen zwakten dat
// af tot "een D-rij met conclusie en een vraag is genoeg"). Hier die rij, zuiver en zonder IO:
//
//   SG-01  apparaten   per apparaat over de maanden op het blad (het venster van de apparaatbron): aandeel in de kosten,
//                      conversies en (als de waarde bruikbaar is) de ROAS. Een kloof (het apparaat met de meeste kosten
//                      rendeert minstens APPARAAT_KLOOF_FACTOR keer slechter dan een ander apparaat met minstens
//                      APPARAAT_MIN_AANDEEL van de kosten) is oranje; anders groen. Nooit een bodcorrectie: de verkopen per
//                      apparaat staan niet in de data (de conversieacties zijn niet per apparaat gesynct), en het aantal
//                      verkopen van het hele account staat erbij ("te weinig om per apparaat op te bieden" onder
//                      APPARAAT_MIN_VERKOPEN per apparaat met kosten). De vraag gaat over de pagina op dat apparaat.
//
// Dagdeel staat niet op het blad (het uurschema is daar per weekdag, niet per uur); die rij is een open punt.
//
// Schaal: per account een som over de apparaatfeiten van het blad (hooguit enkele apparaten maal enkele maanden).
//
// Getest in lib/analysis/maand-v3/__jury_1219_wijzigingen_stapzinnen_test.ts (verzonnen cijfers).

import { formatBedrag } from "@/lib/format/bedrag";
import type { Diagnose } from "./diagnose-types";
import { maandTekst, type FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;

/** Een apparaat telt mee in de vergelijking vanaf dit aandeel van de kosten (eigen afleiding: daaronder is het ruis). */
export const APPARAAT_MIN_AANDEEL = 0.1;
/** Zoveel keer lager rendement op het duurste apparaat is een kloof die een vraag waard is (eigen afleiding). */
export const APPARAAT_KLOOF_FACTOR = 1.5;
/** Per apparaat met kosten zoveel verkopen in het venster voordat een bodcorrectie per apparaat te dragen is (de lat van slim bieden). */
export const APPARAAT_MIN_VERKOPEN = 30;

const NAAM: Record<string, string> = { MOBILE: "mobiel", DESKTOP: "desktop", TABLET: "tablet", CONNECTED_TV: "tv", OTHER: "overig" };
const nl = (x: number, d = 2) => x.toLocaleString("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });

export interface ApparaatRij { apparaat: string; kosten: number; conversies: number; waarde: number; aandeel: number; roas: number | null }

/** Per apparaat de som over de maanden op het blad (accountniveau, niet per campagne), de duurste eerst. Zuiver. */
export function apparatenOpBlad(blad: FeitenBlad): { rijen: ApparaatRij[]; maanden: string[] } {
  const som = new Map<string, { kosten: number; conversies: number; waarde: number }>();
  const maanden = new Set<string>();
  for (const f of blad.feiten) {
    if (f.niveau !== "apparaat" || f.campagne || f.basis || f.relatie !== "waarde" || !/^\d{4}-\d{2}$/.test(f.periode)) continue;
    if (f.metriek !== "kosten" && f.metriek !== "conversies" && f.metriek !== "waarde") continue;
    if (f.periode > blad.focusMaand) continue;
    maanden.add(f.periode);
    const x = som.get(f.naam) ?? { kosten: 0, conversies: 0, waarde: 0 };
    x[f.metriek] += f.waarde;
    som.set(f.naam, x);
  }
  const totaal = [...som.values()].reduce((t, x) => t + x.kosten, 0);
  if (!(totaal > 0)) return { rijen: [], maanden: [] };
  const rijen = [...som.entries()].filter(([, x]) => x.kosten > 0)
    .map(([apparaat, x]) => ({ apparaat, ...x, aandeel: x.kosten / totaal, roas: x.kosten > 0 ? x.waarde / x.kosten : null }))
    .sort((a, b) => b.kosten - a.kosten);
  return { rijen, maanden: [...maanden].sort() };
}

export interface ApparaatOpties {
  /** De waarde is een bruikbare stuurmaat (groene waardemeting of een schone aankoopwaarde); anders geen ROAS per apparaat. */
  waardeBruikbaar: boolean;
  /** De verkopen van het hele account in een venster (kansen.ts, rendementOpVerkopen); null: niet gemeten. */
  verkopen: { aantal: number; van: string; tot: string } | null;
  nieuwePeriode: (tekst: string) => string;
}

/** SG-01. Null zonder apparaatdata of met maar één apparaat met kosten. */
export function diagnoseApparaten(blad: FeitenBlad, opts: ApparaatOpties): Concept | null {
  const { rijen, maanden } = apparatenOpBlad(blad);
  const mee = rijen.filter((r) => r.aandeel >= APPARAAT_MIN_AANDEEL);
  if (mee.length < 2) return null;
  const venster = maanden.length > 1 ? `${maandTekst(maanden[0])} t/m ${maandTekst(maanden.at(-1) as string)}` : maandTekst(maanden[0]);
  const b = (x: number) => formatBedrag(x, blad.valuta, { decimalen: 0 });
  const regel = (r: ApparaatRij) => `${NAAM[r.apparaat] ?? r.apparaat.toLowerCase()} ${nl(r.aandeel * 100, 1)}% van de kosten (${b(r.kosten)}), ${nl(r.conversies, 1)} conversies${opts.waardeBruikbaar && r.roas !== null ? `, ROAS ${nl(r.roas)}x` : ""}`;
  const duurste = mee[0];
  const beste = opts.waardeBruikbaar ? [...mee].filter((r) => r.roas !== null).sort((a, b) => (b.roas as number) - (a.roas as number))[0] : null;
  const kloof = !!beste && beste !== duurste && duurste.roas !== null && duurste.roas > 0 && (beste.roas as number) >= APPARAAT_KLOOF_FACTOR * duurste.roas;
  const teWeinig = opts.verkopen !== null && opts.verkopen.aantal < APPARAAT_MIN_VERKOPEN * mee.length;
  const verkoopZin = opts.verkopen
    ? `Het hele account had ${nl(opts.verkopen.aantal, 1)} verkopen over ${opts.verkopen.van === opts.verkopen.tot ? maandTekst(opts.verkopen.van) : `${maandTekst(opts.verkopen.van)} t/m ${maandTekst(opts.verkopen.tot)}`}; de verkopen per apparaat staan niet in de data${teWeinig ? ", en dat zijn te weinig verkopen om per apparaat op te bieden" : ""}.`
    : "De verkopen per apparaat staan niet in de data.";
  const p = opts.nieuwePeriode(`apparaten over ${venster}: ${mee.map(regel).join("; ")}`);
  const dNaam = NAAM[duurste.apparaat] ?? duurste.apparaat.toLowerCase();
  const conclusie = kloof
    ? `${dNaam} draagt het grootste deel van de kosten met een duidelijk lager rendement dan ${NAAM[beste!.apparaat] ?? beste!.apparaat.toLowerCase()}: eerst de pagina en het contact op ${dNaam} nalopen, geen bodcorrectie per apparaat`
    : "geen kloof tussen de apparaten die een ingreep vraagt";
  return {
    regel: "SG-01", detector: "segment", uitkomst: kloof ? "oranje" : "groen",
    label: `apparaten: ${conclusie}`,
    toelichting: `{${p}}. ${verkoopZin}${kloof ? " Een bodcorrectie per apparaat vraagt verkopen per apparaat; die zijn er niet, dus eerst de vraag." : ""}`,
    bewijs: [p], zekerheid: kloof ? "middel" : "laag",
    gevolgen: {
      verboden: [], verplicht: [],
      vragen: kloof ? [`Werkt de site op ${dNaam} even goed als op ${NAAM[beste!.apparaat] ?? beste!.apparaat.toLowerCase()} (snelheid, formulier, bellen), en komen verkopen via ${dNaam} ergens anders binnen (telefoon, winkel)?`] : [],
      kandidaatActies: [],
    },
  };
}
