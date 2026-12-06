// De data van de Google-biweekly die het model krijgt, als pure functies: wat er in een stap staat,
// en of een stap überhaupt iets heeft om over te schrijven.
//
// Waarom apart van de route (doorlichting december 2026, punt 9):
// - Stap 3 en 4 kregen een lege tabel ("[]") en schreven toch een ontwikkeling per ad group, met
//   drie bevindingen, afgeleid uit de taken. Een stap zonder rijen hoort geen model aan te roepen
//   maar een vaste tekst te geven, zonder top-3. Dat besluit staat hier, zodat een test het kan
//   vastleggen zonder route of database.
// - De biweekly zag geen impressieaandeel. Daardoor bleef "Brand opschalen" staan, terwijl het
//   verlies op budget van Brand vrijwel nul is: meer budget koopt daar niets.
// - De biweekly zag geen zoektermen, terwijl de maandanalyse er hypotheses over vastlegt.
//
// Tweede ronde (review): de data mag alleen als NIEUW bewijs tellen als hij uit de laatste
// afgesloten maand komt. Een zoektermsync die stokt, gaf anders cijfers van drie maanden oud als
// "nieuwe periode", en de lopende maand gaf begin van de maand twee dagen zoektermen waar een
// uitsluitadvies op volgde. En of er budget of bod bij moet, beslist de code, niet het model: met
// dezelfde regels als de losse impressieaandeel-analyse, zodat de klant geen twee adviezen krijgt.

import { addMonths } from "@/lib/period/period-range";
import {
  analyzeCampaignImpressionShare,
  classifyLossDriver,
  MIN_CONVERSIES_BUDGETVERHOGING,
  type CampaignImpressionShareRow,
} from "./impression-share-facts";
import { WASTE_MIN_CLICKS } from "@/lib/signals/google-schedule";

type Rij = Record<string, unknown>;

/** model_used voor een stap die geen model aanriep. Zelfde waarde als de terugvalstappen van de maand. */
export const GEEN_MODEL = "runtime-fallback";

/** Hoeveel zoektermen de stap krijgt: genoeg voor de grote posten, niet zoveel dat de prompt verdrinkt. */
export const MAX_ZOEKTERMEN_OP_KOSTEN = 40;
/** Plus de best converterende termen die niet al bij de duurste zitten. */
export const MAX_ZOEKTERMEN_OP_CONVERSIES = 15;

function getal(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Een fractie (0,28) als percentage met één decimaal; null blijft null (geen Search-campagne). */
function pct(v: unknown): number | null {
  const n = getal(v);
  return n === null ? null : Math.round(n * 1000) / 10;
}

function maandVan(v: unknown): string {
  return String(v ?? "").slice(0, 7);
}

/** De laatste afgesloten maand (JJJJ-MM) bij het einde van de periode: de peilmaand van de biweekly. */
export function afgeslotenMaandVan(periodEnd: string): string {
  return addMonths(periodEnd.slice(0, 7), -1);
}

/** De jongste maand in de rijen die niet later is dan `uiterlijk`; null als die er niet is. */
function jongsteMaandTot(rijen: Rij[], uiterlijk: string): string | null {
  const maanden = rijen.map((r) => maandVan(r.month)).filter((m) => m.length === 7 && m <= uiterlijk);
  return maanden.length === 0 ? null : maanden.reduce((a, b) => (b > a ? b : a));
}

/**
 * Het impressieaandeel per campagne en maand, met het verlies op budget en op rang APART en als
 * percentage. Fracties gingen in de maandroute als 0.28 mee; een model dat "0,28%" schrijft is dan
 * een factor honderd ernaast, en het verschil tussen budget en rang is de hele reden van de tabel.
 */
export function impressieaandeelRijen(rijen: Rij[]): Rij[] {
  return rijen
    .map((r) => ({
      maand: maandVan(r.month),
      campagne: String(r.campaign_name ?? ""),
      type: r.campaign_type ?? null,
      impressieaandeel_pct: pct(r.search_impression_share),
      verloren_op_budget_pct: pct(r.search_budget_lost_is),
      verloren_op_rang_pct: pct(r.search_rank_lost_is),
      dagbudget: getal(r.daily_budget),
      budgetbenutting_pct: pct(r.budget_utilization),
    }))
    .sort((a, b) => a.maand.localeCompare(b.maand) || a.campagne.localeCompare(b.campagne));
}

export interface ZoektermSelectie {
  /** De maand (JJJJ-MM) waar de rijen uit komen: de laatste afgesloten maand. Null zonder verse rijen. */
  maand: string | null;
  rijen: Rij[];
  /** Hoeveel termen die maand had, voor de kop: de stap ziet een selectie, geen volledige lijst. */
  totaalInMaand: number;
  /**
   * De jongste maand in de data als die OUDER is dan de laatste afgesloten maand: dan is er geen
   * nieuw zoektermbewijs, en de stap moet dat zeggen in plaats van oude termen als nieuw te lezen.
   */
  verouderdeMaand: string | null;
}

/**
 * De zoektermen van de laatste AFGESLOTEN maand: de duurste, plus de best converterende die daar
 * niet bij zitten. Niet de lopende maand: begin van de maand zijn dat een of twee dagen, en een dure
 * term met nul conversies over twee dagen is conversievertraging, geen verspilling. Niet een oudere
 * maand als die de laatste in de data is: dat is geen nieuw bewijs (verouderdeMaand).
 *
 * Elke rij zonder conversies krijgt het oordeel of nul conversies bewijs is: pas vanaf
 * WASTE_MIN_CLICKS klikken, dezelfde grens als de dagdeelsignalen. Zo beslist de code wanneer een
 * term "geld kost zonder conversie", niet het model op een handvol klikken.
 */
export function zoektermenLaatstePeriode(
  rijen: Rij[],
  periodEnd: string,
  maxOpKosten = MAX_ZOEKTERMEN_OP_KOSTEN,
  maxOpConversies = MAX_ZOEKTERMEN_OP_CONVERSIES
): ZoektermSelectie {
  const peilmaand = afgeslotenMaandVan(periodEnd);
  const jongste = jongsteMaandTot(rijen, peilmaand);
  if (jongste === null) return { maand: null, rijen: [], totaalInMaand: 0, verouderdeMaand: null };
  if (jongste < peilmaand) return { maand: null, rijen: [], totaalInMaand: 0, verouderdeMaand: jongste };
  const inMaand = rijen.filter((r) => maandVan(r.month) === peilmaand);

  const opKosten = [...inMaand].sort((a, b) => (getal(b.cost) ?? 0) - (getal(a.cost) ?? 0));
  const gekozen = opKosten.slice(0, maxOpKosten);
  const alGekozen = new Set(gekozen);
  const opConversies = inMaand
    .filter((r) => !alGekozen.has(r) && (getal(r.conversions) ?? 0) > 0)
    .sort((a, b) => (getal(b.conversions) ?? 0) - (getal(a.conversions) ?? 0))
    .slice(0, maxOpConversies);

  return {
    maand: peilmaand,
    totaalInMaand: inMaand.length,
    verouderdeMaand: null,
    rijen: [...gekozen, ...opConversies].map((r) => {
      const conversies = getal(r.conversions);
      const klikken = getal(r.clicks);
      return {
        zoekterm: String(r.search_term ?? ""),
        campagne: r.campaign_name ?? null,
        ad_group: r.ad_group_name ?? null,
        match_type: r.match_type ?? null,
        impressies: getal(r.impressions),
        klikken,
        kosten: getal(r.cost),
        conversies,
        conversiewaarde: getal(r.conversions_value),
        nul_conversies_is_bewijs: (conversies ?? 0) > 0
          ? "n.v.t."
          : (klikken ?? 0) >= WASTE_MIN_CLICKS ? "ja" : `nee, onder ${WASTE_MIN_CLICKS} klikken`,
      };
    }),
  };
}

/**
 * De vaste uitvoer van een stap zonder data. Bewust zonder "TOP 3 BEVINDINGEN": extractTopFindings
 * in de route leest die regel als bevindingen, en een stap zonder data heeft er geen.
 */
export function geenDataUitvoer(stapTitel: string, wat: string): string {
  return `Geen data. Voor ${stapTitel} staan deze periode geen ${wat} in de database. Deze stap is niet uitgevoerd en levert geen bevindingen; de ontwikkeling op dit niveau is NOG NIET TE BEOORDELEN.`;
}

export interface Stap3Invoer {
  adgroups: Rij[];
  zoektermen: ZoektermSelectie;
  /** Tabelopmaak van de route (toPromptTable), van buiten zodat deze module geen routecode trekt. */
  tabel: (rijen: Rij[]) => string;
}

/** Stap 3 heeft iets om over te schrijven als er ad group-rijen OF zoektermen zijn. */
export function stap3HeeftData(invoer: Pick<Stap3Invoer, "adgroups" | "zoektermen">): boolean {
  return invoer.adgroups.length > 0 || invoer.zoektermen.rijen.length > 0;
}

/**
 * De datablokken van stap 3. Een lege tabel gaat niet als "[]" mee maar als een zin: "[]" las het
 * model als een tabel die het mocht aanvullen.
 */
export function stap3DataBlokken({ adgroups, zoektermen, tabel }: Stap3Invoer): string {
  const adgroupBlok = adgroups.length > 0
    ? `## Ad Group Performance (laatste 3 maanden)
\`\`\`
${tabel(adgroups)}
\`\`\``
    : `## Ad Group Performance (laatste 3 maanden)
Geen ad group-rijen voor deze periode. Schrijf niets over de ontwikkeling van ad groups.`;
  const zoektermBlok = zoektermen.rijen.length > 0
    ? `## Zoektermen (maand ${zoektermen.maand}, de laatste afgesloten maand; de lopende maand is onvolledig en staat er niet in; de duurste plus de best converterende daarbuiten, ${zoektermen.rijen.length} van ${zoektermen.totaalInMaand} termen)
\`\`\`
${tabel(zoektermen.rijen)}
\`\`\``
    : zoektermen.verouderdeMaand
      ? `## Zoektermen
Het jongste zoektermrapport is van ${zoektermen.verouderdeMaand}, ouder dan de laatste afgesloten maand. Dat is geen nieuwe data: schrijf niets over zoektermen behalve dat de zoektermdata verouderd is.`
      : `## Zoektermen
Geen zoektermrijen voor deze periode. Schrijf niets over zoektermen.`;
  return `${adgroupBlok}

${zoektermBlok}`;
}

export interface ImpressieaandeelBeoordeling {
  /** Alle rijen, als percentages (impressieaandeelRijen): de ontwikkeling over de maanden. */
  rijen: Rij[];
  /** De laatste afgesloten maand als daar rijen voor zijn; anders null. */
  peilmaand: string | null;
  /** De jongste maand als die ouder is dan de laatste afgesloten maand: geen nieuw bewijs. */
  verouderdeMaand: string | null;
  /** Per Search-campagne in de peilmaand: oorzaak en de voorberekende actiekandidaat. */
  acties: Rij[];
}

export interface ImpressieaandeelInvoer {
  /** ads_campaign_impression_share, met campaign_id, conversions en cost. */
  rijen: Rij[];
  periodEnd: string;
  /** Het CPA-doel van de klant, als dat er is. */
  cpaDoel?: number | null;
  /** Het ROAS-doel van de klant, als dat er is. */
  roasDoel?: number | null;
  /** ads_campaign_monthly (campaign_name, month, cost, conversions_value): voor de ROAS per campagne. */
  campagneRijen?: Rij[];
}

const OORZAAK: Record<string, string> = { budget: "budget", rank: "rang", mixed: "budget en rang", none: "gezond" };

/**
 * De voorberekende actiekandidaat per Search-campagne. Twee regels die het model niet zelf mag
 * toepassen, want het deed het verkeerd:
 * - Budget: precies de no-go van de losse impressieaandeel-analyse (analyzeCampaignImpressionShare):
 *   geen budgetverhoging onder MIN_CONVERSIES_BUDGETVERHOGING conversies, of met een CPA boven het
 *   doel (zonder doel: boven de account-CPA). Zo zegt de biweekly niets anders dan die analyse.
 * - Rang: alleen een ingreep (bod of kwaliteit) als de campagne haar EXPLICIETE CPA- of ROAS-doel
 *   mist. Verlies op rang bij een campagne op doel is een diagnose, geen probleem. Zonder doel is
 *   er geen maatstaf: de account-CPA is een mengsel van campagnes (Brand trekt hem omlaag) en
 *   maakte van GRA, op koers (S11), een campagne "boven de CPA" met een bodverhoging als advies.
 *
 * De peilmaand is de laatste AFGESLOTEN maand: in de lopende maand is het volume nooit genoeg.
 */
export function beoordeelImpressieaandeel(invoer: ImpressieaandeelInvoer): ImpressieaandeelBeoordeling {
  const rijen = impressieaandeelRijen(invoer.rijen);
  const afgesloten = afgeslotenMaandVan(invoer.periodEnd);
  const jongste = jongsteMaandTot(invoer.rijen, afgesloten);
  if (jongste === null || jongste < afgesloten) {
    return { rijen, peilmaand: null, verouderdeMaand: jongste, acties: [] };
  }

  const inPeilmaand = invoer.rijen.filter((r) => maandVan(r.month) === afgesloten
    && (getal(r.search_budget_lost_is) !== null || getal(r.search_rank_lost_is) !== null));
  const cpaDoel = invoer.cpaDoel != null && invoer.cpaDoel > 0 ? invoer.cpaDoel : null;
  const roasDoel = invoer.roasDoel != null && invoer.roasDoel > 0 ? invoer.roasDoel : null;
  const { campaigns } = analyzeCampaignImpressionShare(
    inPeilmaand.map((r): CampaignImpressionShareRow => ({
      campaign_id: String(r.campaign_id ?? r.campaign_name ?? ""),
      campaign_name: String(r.campaign_name ?? ""),
      campaign_type: (r.campaign_type as string | null) ?? null,
      month: String(r.month),
      conversions: getal(r.conversions),
      cost: getal(r.cost),
      search_impression_share: getal(r.search_impression_share),
      search_budget_lost_is: getal(r.search_budget_lost_is),
      search_rank_lost_is: getal(r.search_rank_lost_is),
    })),
    { cpaTarget: cpaDoel }
  );

  const waarde = new Map<string, { kosten: number; waarde: number }>();
  for (const r of invoer.campagneRijen ?? []) {
    if (maandVan(r.month) !== afgesloten) continue;
    const k = String(r.campaign_name ?? "");
    const oud = waarde.get(k) ?? { kosten: 0, waarde: 0 };
    waarde.set(k, { kosten: oud.kosten + (getal(r.cost) ?? 0), waarde: oud.waarde + (getal(r.conversions_value) ?? 0) });
  }

  const acties = campaigns.map((c) => {
    const roasRij = waarde.get(c.campaignName);
    const roas = roasDoel !== null && roasRij && roasRij.kosten > 0 ? roasRij.waarde / roasRij.kosten : null;
    // Haalt de campagne haar expliciete doel? null: er is geen doel om tegen te toetsen.
    const opDoel = roasDoel !== null && roas !== null ? roas >= roasDoel
      : cpaDoel !== null ? c.cpa !== null && c.cpa <= cpaDoel
      : null;
    const driver = classifyLossDriver(c.budgetLostIs, c.rankLostIs);
    const rangDeel = opDoel === false
      ? "verlies op rang: bod, kwaliteit of advertentierelevantie, want de campagne haalt haar doel niet"
      : opDoel === true
        ? "verlies op rang benoemen, geen ingreep: de campagne haalt haar doel"
        : "verlies op rang benoemen, geen ingreep: er is geen CPA- of ROAS-doel om tegen te toetsen";
    const budgetDeel = c.action === "raise_budget" || c.action === "both"
      ? "meer budget onderbouwd"
      : c.conversions === 0
        ? "geen budgetverhoging: geen conversies"
        : c.budgetTegengehouden
          ? `geen budgetverhoging: ${c.budgetTegengehouden}`
          : "geen budgetverhoging";
    const actiekandidaat = driver === "none"
      ? "geen ingreep: het verlies is samen onder 5%"
      : driver === "budget" ? budgetDeel
      : driver === "rank" ? rangDeel
      : `${budgetDeel}; ${rangDeel}`;
    return {
      peilmaand: afgesloten,
      campagne: c.campaignName,
      verloren_op_budget_pct: Math.round(c.budgetLostIs * 1000) / 10,
      verloren_op_rang_pct: Math.round(c.rankLostIs * 1000) / 10,
      conversies: c.conversions,
      cpa: c.cpa,
      ...(roas !== null ? { roas: Math.round(roas * 100) / 100 } : {}),
      oorzaak: OORZAAK[driver],
      actiekandidaat,
    };
  });

  return { rijen, peilmaand: afgesloten, verouderdeMaand: null, acties };
}

/**
 * Het impressieaandeelblok van stap 2. Zonder rijen een zin; het verbod op schaaladvies geldt dan
 * alleen voor Search, want Performance Max, Display en Shopping hebben nooit een Search-
 * impressieaandeel en hun groeihefboom is CPA of ROAS tegen het doel.
 */
export function impressieaandeelBlok(b: ImpressieaandeelBeoordeling, tabel: (rijen: Rij[]) => string): string {
  const zonderIs = `Onderbouw een budgetadvies voor Search-campagnes dan niet met impressieaandeel en geef voor Search-campagnes geen advies om budget te verhogen of op te schalen. Voor andere campagnetypes alleen met CPA of ROAS binnen het doel en minimaal ${MIN_CONVERSIES_BUDGETVERHOGING} conversies in de laatste afgesloten maand.`;
  if (b.rijen.length === 0) {
    return `## Impressieaandeel per campagne
Geen impressieaandeel-rijen voor deze periode. ${zonderIs}`;
  }
  const historie = `## Impressieaandeel per campagne (maandelijks, in procenten; verlies op budget en op rang apart)
\`\`\`
${tabel(b.rijen)}
\`\`\``;
  if (b.peilmaand === null) {
    return `${historie}

${b.verouderdeMaand
  ? `Verouderd: het jongste impressieaandeel is van ${b.verouderdeMaand}, niet van de laatste afgesloten maand. Dat is geen nieuwe data: gebruik het niet voor HOUDT STAND of HOUDT NIET.`
  : "Er is nog geen impressieaandeel van de laatste afgesloten maand, alleen van de lopende: te weinig volume om op te oordelen. Gebruik het niet voor HOUDT STAND of HOUDT NIET."} ${zonderIs}`;
  }
  return `${historie}

## Actiekandidaat per Search-campagne (voorberekend, peilmaand ${b.peilmaand}, de laatste afgesloten maand)
\`\`\`
${tabel(b.acties)}
\`\`\``;
}
