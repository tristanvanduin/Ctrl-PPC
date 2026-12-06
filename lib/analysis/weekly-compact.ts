// ============================================================================
// WEEKLY STAP 3 COMPACT: de weekvergelijking in code, en de prompt van stap 3 op één plek.
// ============================================================================
//
// Voorstel 4 en 7 uit docs/ai-kosten-besparing-2026-12.md. Achter één schakelaar
// (WEEKLY_COMPACT=aan) die standaard UIT staat: zonder schakelaar is de prompt van stap 3 byte voor
// byte die van voorheen (lib/analysis/__weekly_compact_test.ts legt hem naast vastgelegde prompts
// van 6 december 2026). Aanzetten pas na de gepaarde meting uit de kop van
// scripts/meet-weekly-compact.ts; die meting kost geld en vraagt akkoord van de eigenaar.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Stap 3 van de Meta-, LinkedIn- en Microsoft-weekly draait op het zware niveau en kreeg 60 dagen
// dagrijen per campagne met de opdracht "tel zelf de laatste 7 dagen en de 7 daarvoor op". Bij Meta
// en LinkedIn was die ene tabel ~85% van de invoer (53.000 tot 56.000 tokens). Optellen is werk
// voor code: exact, gratis, en daarna herkent de brondata-toets de weeksommen ook (die zocht ze
// tot nu toe tevergeefs, want een som van dagrijen staat nergens als getal).
//
// ── WAT ER NIET MAG VERDWIJNEN ──────────────────────────────────────────────
//
// De beste bevindingen op de demo komen van BUITEN het weekvenster: de stap bij een campagne op
// een bepaalde dag weken terug, een trage daling van add_to_cart over meerdere weken. Een versie
// met alleen 7 tegen 7 dagen is daarom weerlegd. Hier blijft het hele venster over als weektotalen
// met ALLE optelbare prestatiekolommen, plus de laatste 14 dagen per dag om de dag van een stap te
// vinden. Verhoudingen (CTR, CPC, frequentie) en bereik tellen niet op over dagen; die staan per
// week als het gemiddelde van de dagwaarden (`<kolom>_daggem`). Zonder die weekwaarde verdween een
// stap van weken terug uit de invoer: op de demo loopt de frequentie van Awareness EU op 7 november
// van 1,3 naar 1,6 (S2), 28 dagen voor het anker, en in de laatste 14 dagen stond alleen nog 1,6.
//
// ── HET ANKER ───────────────────────────────────────────────────────────────
//
// De weken hangen aan de laatste dag MET DATA, niet aan vandaag. De sync loopt een of twee dagen
// achter; "laatste 7 dagen" vanaf vandaag telde dan vijf dagen tegen zeven en meldde elke campagne
// als dalend.

import { toPromptTable, TECHNISCHE_KOLOMMEN, nietGemetenRegel } from "./prompt-table";
import { addDays } from "@/lib/reporting-date";

type Rij = Record<string, unknown>;

/**
 * De schakelaar. Alleen precies "aan": een typefout, "true" of "1" laat productie zoals hij is,
 * want een besparing die per ongeluk aangaat verandert de invoer van de stap waar het zware model
 * het verschil maakt, zonder meting.
 */
export function weeklyCompactAan(env: Record<string, string | undefined> = process.env): boolean {
  return env.WEEKLY_COMPACT === "aan";
}

/**
 * Kolommen die niet optellen over dagen: verhoudingen en uniek bereik. Een som van zeven dag-CTR's
 * is geen week-CTR, en zeven keer een bereik van 1.000 is geen bereik van 7.000.
 */
const VERHOUDING = /(^|_)(ctr|cpc|cpm|cpa|cpl|roas|rate|frequency|reach|avg|share|score|position)($|_)/i;

export function isVerhoudingKolom(naam: string): boolean {
  return VERHOUDING.test(naam);
}

/** Kolommen die een rij aanwijzen en geen prestatie zijn. */
const SLEUTELKOLOM = /^(date|entity_name)$|(^|_)(id|urn)$/i;


function getal(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v.trim())) return Number(v);
  return null;
}

/** Twee decimalen: een som van floats (0,1 + 0,2) mag niet als 0,30000000000000004 in de prompt. */
function rond(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Vier decimalen voor een daggemiddelde: een CTR als fractie (0,0123) zou op twee decimalen tot 0,01
 * afronden en een daling van 0,0123 naar 0,0081 onzichtbaar maken.
 */
function rond4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/** Achtervoegsel van de weekwaarde van een verhoudingskolom. */
export const DAGGEM = "_daggem";

/** Gemiddelde van de gemeten dagwaarden; null als geen dag de kolom meet. */
function daggemiddelde(rijen: Rij[], kolom: string): number | null {
  const waarden = rijen.map((r) => getal(r[kolom])).filter((n): n is number => n !== null);
  return waarden.length === 0 ? null : rond4(waarden.reduce((a, b) => a + b, 0) / waarden.length);
}

function sleutelVan(r: Rij): string {
  return String(r.entity_id ?? r.entity_urn ?? "");
}

function datumVan(r: Rij): string {
  return String(r.date ?? "").slice(0, 10);
}

/** De optelbare prestatiekolommen: numeriek ergens in de tabel, geen sleutel, geen verhouding, niet technisch. */
function optelbareKolommen(rijen: Rij[]): { optelbaar: string[]; verhouding: string[] } {
  const kolommen: string[] = [];
  const gezien = new Set<string>();
  for (const r of rijen) for (const k of Object.keys(r)) if (!gezien.has(k)) { gezien.add(k); kolommen.push(k); }
  const numeriek = kolommen.filter((k) => !TECHNISCHE_KOLOMMEN.includes(k) && !SLEUTELKOLOM.test(k) && rijen.some((r) => getal(r[k]) !== null));
  return {
    optelbaar: numeriek.filter((k) => !isVerhoudingKolom(k)),
    verhouding: numeriek.filter((k) => isVerhoudingKolom(k)),
  };
}

/** Som van een kolom over rijen; null als geen enkele rij hem meet (niet gemeten is geen 0). */
function som(rijen: Rij[], kolom: string): number | null {
  let totaal = 0, gemeten = false;
  for (const r of rijen) {
    const n = getal(r[kolom]);
    if (n !== null) { totaal += n; gemeten = true; }
  }
  return gemeten ? rond(totaal) : null;
}

/**
 * Procentuele verandering. "n.v.t." als de vorige week 0 was: er is dan geen percentage, en een
 * lege cel of null zou lezen als niet gemeten. null als een van beide niet gemeten is.
 */
function verschilPct(vorige: number | null, laatste: number | null): number | string | null {
  if (vorige === null || laatste === null) return null;
  if (vorige === 0) return laatste === 0 ? 0 : "n.v.t.";
  return Math.round(((laatste - vorige) / vorige) * 1000) / 10;
}

export interface Weekvergelijking {
  /** De laatste dag met data; null zonder rijen. */
  anker: string | null;
  laatste: { van: string; tm: string } | null;
  vorige: { van: string; tm: string } | null;
  /** Per campagne: spend in beide weken, het verschil per optelbare kolom, en de vlag. */
  perCampagne: Rij[];
  /** Per campagne en week van 7 dagen (eindigend op het anker) de som van elke optelbare kolom. */
  weektotalen: Rij[];
  /** De dagrijen van de laatste 14 dagen tot en met het anker, ongewijzigd. */
  laatste14: Rij[];
  /** Kolommen met data die niet opgeteld zijn (verhoudingen, bereik); per week als `<kolom>_daggem`. */
  nietOpgeteld: string[];
  /**
   * Kolommen die in de laatste 14 dagen overal leeg zijn maar eerder in het venster wel gemeten. De
   * dagtabel mag die niet "niet gemeten in deze periode" noemen: het verloop staat in de weektotalen.
   */
  eerderGemeten: string[];
}

/** De drempel uit de prompt ("stijgingen of dalingen >30% WoW"); hier gerekend in plaats van door het model. */
export const AFWIJKING_PCT = 30;

/**
 * Rekent de weekvergelijking uit dagrijen per campagne (date, entity_id of entity_urn,
 * entity_name). `vensterStart` is de eerste dag die de route OPHAALDE: alleen daarmee is te zien
 * of een campagne echt nieuw is of alleen vóór het venster al liep.
 */
export function berekenWeekvergelijking(rijen: Rij[], opties: { vensterStart: string }): Weekvergelijking {
  const metDatum = rijen.filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(datumVan(r)));
  if (metDatum.length === 0) {
    return { anker: null, laatste: null, vorige: null, perCampagne: [], weektotalen: [], laatste14: [], nietOpgeteld: [], eerderGemeten: [] };
  }
  const anker = metDatum.map(datumVan).reduce((a, b) => (b > a ? b : a));
  const laatste = { van: addDays(anker, -6), tm: anker };
  const vorige = { van: addDays(anker, -13), tm: addDays(anker, -7) };
  const { optelbaar, verhouding } = optelbareKolommen(metDatum);
  // Dezelfde sleutelnaam als in de dagtabel (LinkedIn: entity_urn), zodat het model de rijen van
  // de drie tabellen op dezelfde kolom kan koppelen.
  const sleutelKolom = metDatum.some((r) => r.entity_id != null) ? "entity_id" : "entity_urn";
  const binnen = (r: Rij, v: { van: string; tm: string }) => datumVan(r) >= v.van && datumVan(r) <= v.tm;

  // Campagnes in volgorde van eerste voorkomen: dezelfde volgorde als de dagtabel.
  const campagnes = new Map<string, { naam: unknown; rijen: Rij[] }>();
  for (const r of metDatum) {
    const k = sleutelVan(r);
    const c = campagnes.get(k) ?? { naam: r.entity_name ?? k, rijen: [] };
    c.rijen.push(r);
    campagnes.set(k, c);
  }

  // Ligt het venster niet ver genoeg terug, dan kan geen enkele campagne "nieuw" heten: zonder
  // vorige week is er geen basis, maar dat is iets anders dan een campagne die net begon.
  const vensterDektVorige = opties.vensterStart <= vorige.van;

  const perCampagne: Rij[] = [];
  const weektotalen: Rij[] = [];
  for (const [sleutel, c] of campagnes) {
    const eerste = c.rijen.map(datumVan).reduce((a, b) => (b < a ? b : a));
    const inLaatste = c.rijen.filter((r) => binnen(r, laatste));
    const inVorige = c.rijen.filter((r) => binnen(r, vorige));
    const spendVorige = som(inVorige, "spend") ?? 0;
    const spendLaatste = som(inLaatste, "spend") ?? 0;
    const nieuw = vensterDektVorige && eerste > vorige.van;
    const spendPct = verschilPct(spendVorige, spendLaatste);
    const vlag = nieuw ? "nieuw"
      : !vensterDektVorige ? "geen basis"
      : spendVorige === 0 && spendLaatste > 0 ? "hervat"
      : typeof spendPct === "number" && Math.abs(spendPct) > AFWIJKING_PCT ? "afwijking"
      : "";
    const rij: Rij = {
      campagne: c.naam,
      [sleutelKolom]: sleutel,
      vlag,
      spend_vorige7: spendVorige,
      spend_laatste7: spendLaatste,
      spend_pct: nieuw ? "n.v.t." : spendPct,
    };
    for (const k of optelbaar) {
      if (k === "spend") continue;
      rij[`${k}_pct`] = nieuw ? "n.v.t." : verschilPct(som(inVorige, k), som(inLaatste, k));
    }
    perCampagne.push(rij);

    // Weken terug vanaf het anker tot de eerste dag in het venster. Een week zonder rijen voor
    // deze campagne komt er niet in; dagen_met_data zegt hoe vol een week is die er wel staat.
    const vroegste = opties.vensterStart < eerste ? eerste : opties.vensterStart;
    for (let w = 0; ; w++) {
      const tm = addDays(anker, -7 * w);
      const van = addDays(tm, -6);
      if (tm < vroegste) break;
      const inWeek = c.rijen.filter((r) => datumVan(r) >= van && datumVan(r) <= tm);
      if (inWeek.length === 0) continue;
      const weekRij: Rij = {
        campagne: c.naam,
        [sleutelKolom]: sleutel,
        week_vanaf: van,
        week_tm: tm,
        dagen_met_data: new Set(inWeek.map(datumVan)).size,
      };
      for (const k of optelbaar) weekRij[k] = som(inWeek, k);
      for (const k of verhouding) weekRij[`${k}${DAGGEM}`] = daggemiddelde(inWeek, k);
      weektotalen.push(weekRij);
    }
  }
  // Oudste week eerst per campagne leest als een reeks; de lus hierboven liep terug in de tijd.
  weektotalen.sort((a, b) => {
    const ca = String(a[sleutelKolom]), cb = String(b[sleutelKolom]);
    const ia = [...campagnes.keys()].indexOf(ca), ib = [...campagnes.keys()].indexOf(cb);
    return ia !== ib ? ia - ib : String(a.week_vanaf).localeCompare(String(b.week_vanaf));
  });

  const laatste14 = metDatum.filter((r) => datumVan(r) >= vorige.van && datumVan(r) <= anker);
  const nietOpgeteld = verhouding.filter((k) => metDatum.some((r) => getal(r[k]) !== null));
  const gemeten = (r: Rij, k: string) => r[k] !== null && r[k] !== undefined;
  const alleKolommen = [...new Set(metDatum.flatMap((r) => Object.keys(r)))];
  const eerderGemeten = alleKolommen.filter((k) => !TECHNISCHE_KOLOMMEN.includes(k)
    && laatste14.every((r) => !gemeten(r, k)) && metDatum.some((r) => gemeten(r, k)));
  return { anker, laatste, vorige, perCampagne, weektotalen, laatste14, nietOpgeteld, eerderGemeten };
}

const OUDE_KOP = "## Campaign Performance (laatste 60 dagen, voor spend-anomalie WoW-check)";

/** De regel onder de dagtabel voor kolommen die alleen in de laatste 14 dagen leeg zijn. */
export const EERDER_GEMETEN_PREFIX = "leeg in de laatste 14 dagen, eerder wel gemeten (zie de weektotalen): ";

/**
 * Het campagnedeel van de stap 3-prompt, met wat er in de brondata-toets bij moet. Uit: de
 * dagtabel van het hele venster zoals altijd, en niets extra's voor de toets (de dagrijen gaan er
 * al in). Aan: de drie voorberekende tabellen, en de twee berekende tabellen ook naar de toets.
 */
export function stap3Campagnedeel(rijen: Rij[], opties: { compact: boolean; vensterStart: string }): { tekst: string; bronFeiten: unknown[] } {
  if (!opties.compact) {
    return { tekst: `${OUDE_KOP}\n\`\`\`\n${toPromptTable(rijen)}\n\`\`\``, bronFeiten: [] };
  }
  const w = berekenWeekvergelijking(rijen, { vensterStart: opties.vensterStart });
  if (!w.anker || !w.laatste || !w.vorige) {
    // Geen dagrijen: dan valt er niets voor te rekenen, en een lege tabel met uitleg erboven zegt
    // meer dan drie lege tabellen.
    return { tekst: `${OUDE_KOP}\n\`\`\`\n${toPromptTable(rijen, { compact: true })}\n\`\`\``, bronFeiten: [] };
  }
  const nietOpgeteld = w.nietOpgeteld.length > 0
    ? `\nNiet opgeteld (verhouding of uniek bereik): ${w.nietOpgeteld.join(", ")}. Per week staat ${w.nietOpgeteld.map((k) => `${k}${DAGGEM}`).join(", ")}: het gemiddelde van de dagwaarden in die week, geen weekverhouding; per dag staan ze in de laatste tabel.`
    : "";
  // De dagtabel noemt een kolom die alleen in de laatste 14 dagen leeg is, apart: "niet gemeten in
  // deze periode" zou daar zeggen dat hij nooit gemeten is.
  const dagVoet = (leeg: readonly string[]) => {
    const nooit = leeg.filter((k) => !w.eerderGemeten.includes(k));
    const eerder = leeg.filter((k) => w.eerderGemeten.includes(k));
    return [
      nietGemetenRegel(nooit),
      eerder.length > 0 ? `${EERDER_GEMETEN_PREFIX}${eerder.join(", ")}` : "",
    ].filter(Boolean).join("\n");
  };
  const tekst = `## Weekvergelijking per campagne (voorberekend, verankerd aan de laatste datadag ${w.anker})
Laatste 7 dagen: ${w.laatste.van} t/m ${w.laatste.tm}. Vorige 7 dagen: ${w.vorige.van} t/m ${w.vorige.tm}.
*_pct = (laatste - vorige) / vorige x 100. n.v.t. = vorige week 0, of een nieuwe campagne.
vlag: afwijking = spend meer dan ${AFWIJKING_PCT}% anders dan de vorige week; nieuw = eerste datadag na ${w.vorige.van}, geen vergelijkingsbasis en geen anomalie; hervat = vorige week geen spend.
\`\`\`
${toPromptTable(w.perCampagne, { compact: true })}
\`\`\`

## Weektotalen per campagne (het hele venster, weken van 7 dagen die eindigen op ${w.anker})
dagen_met_data onder 7: een onvolledige week (begin van het venster, of de campagne liep niet elke dag).${nietOpgeteld}
\`\`\`
${toPromptTable(w.weektotalen, { compact: true })}
\`\`\`

## Campaign Performance (dagelijks, laatste 14 dagen t/m ${w.anker})
\`\`\`
${toPromptTable(w.laatste14, { compact: true, voet: dagVoet })}
\`\`\``;
  return { tekst, bronFeiten: [w.perCampagne, w.weektotalen] };
}

export type Stap3Kanaal = "meta_ads" | "linkedin_ads" | "microsoft_ads";

const STAP3_KANAAL: Record<Stap3Kanaal, { platform: string; stap2: string; instellingenKop: string }> = {
  meta_ads: {
    platform: "Meta Ads",
    stap2: "Ad Set en Ad Bleeders",
    instellingenKop: "## Ad set-instellingen (dagbudget, optimalisatiedoel, learning-status -- voor de Budget vs. Vraag-analyse)",
  },
  linkedin_ads: {
    platform: "LinkedIn Ads",
    stap2: "Campagne en Creative Bleeders",
    instellingenKop: "## Campagne-instellingen (dagbudget, biedstrategie, eenheidsprijs -- voor de Budget vs. Vraag-analyse)",
  },
  microsoft_ads: {
    platform: "Microsoft Ads",
    stap2: "Keyword en Zoekterm Bleeders",
    instellingenKop: "## Campagne-instellingen (dagbudget, biedstrategie, import_source -- voor de Budget vs. Vraag-analyse en de import-wortelooorzaak)",
  },
};

/**
 * De userMessage van weekly stap 3 voor Meta, LinkedIn en Microsoft. Stond drie keer inline in de
 * route; hier, zodat de test hem uit een vastgelegde invoer kan opbouwen en byte voor byte naast
 * de vastgelegde prompt kan leggen. Google heeft een maandtabel en blijft in de route.
 */
export function weeklyStap3Bericht(input: {
  kanaal: Stap3Kanaal;
  clientId: string;
  periodStart: string;
  periodEnd: string;
  sharedContext: string;
  stap1: string;
  stap2: string;
  campagnedeel: string;
  instellingen: unknown[];
  /** Alleen Microsoft. */
  impressieaandeel?: unknown[];
}): string {
  const k = STAP3_KANAAL[input.kanaal];
  const impressie = input.impressieaandeel !== undefined
    ? `\n\n## Impressieaandeel (budget_lost_is = aandeel gemist DOOR budget, rank_lost_is = gemist door positie)
\`\`\`
${toPromptTable(input.impressieaandeel)}
\`\`\``
    : "";
  return `Voer stap 3 (Budget & Spend Anomalies) en het afsluitende Weekoverzicht uit voor client "${input.clientId}" (${k.platform}).
Periode: ${input.periodStart} t/m ${input.periodEnd}.${input.sharedContext}

## Conclusie stap 1 (Account Health Check)
${input.stap1}

## Conclusie stap 2 (${k.stap2})
${input.stap2}

${input.campagnedeel}

${k.instellingenKop}
\`\`\`
${toPromptTable(input.instellingen)}
\`\`\`${impressie}

Focus alleen op anomalies en bleeders die directe actie vereisen.`;
}
