// De toetsset voor de Google Ads-weekanalyse: de DATA van veertien gesimuleerde accounts.
//
// ── WAT DIT IS, EN WAT HET NIET IS ──────────────────────────────────────────
//
// Een vaste, aparte set gesimuleerde Google Ads-accounts (client_id toets-01 t/m toets-14, onder een
// eigen bureau "Toetsset") waarop de weekanalyse (app/api/analysis/weekly/route.ts, Google-tak) wordt
// GETOETST. Per account is vooraf vastgelegd wat een goede PPC-specialist zou concluderen
// (docs/toetsset-google-week.md, goedgekeurd door de eigenaar op 7 december 2026) en wat de analyse dus hoort te
// vinden, te adviseren en vooral NIET te adviseren. De scorer staat in lib/eval/toetsset-google-week.ts.
//
// De set dient NOOIT om prompts te verbeteren. Wie een prompt bijstelt tot deze set groen wordt,
// meet daarna niets meer: dan is het een tweede evaluatieset, en de demo heeft er al een
// (lib/eval/demo-scenarios.ts). Daarom staat hij los van alles wat prompts afstemt: vastleggen voor
// de proefbank weigert een toets-klant (lib/eval/vastlegging.ts), de proefbank weigert een
// fixture-set van een toets-klant (lib/eval/proefbank.ts), en de evaluatieset weigert hem ook
// (scripts/score-evaluatieset.mjs).
//
// ── HOE DE DATA ONTSTAAT ────────────────────────────────────────────────────
//
// Per campagne per DAG, ruim dertien maanden terug (vanaf de eerste van de maand die 430 dagen voor
// gisteren valt), deterministisch (dezelfde ankerdag geeft dezelfde rijen). Een dag is: vraag
// (vertoningen) maal seizoen, weekdag en ruis; dan CTR, CPC en conversieratio met eigen ruis;
// een dagbudget dat de vertoningen afkapt als de vraag meer kost dan het budget (dat verlies is het
// impressieaandeel dat aan budget verloren gaat); conversies als geheel getal met cumulatieve
// afronding, zodat een stroom van 0,2 per dag niet structureel naar nul afrondt. Per case buigt
// een bijstelling dat verloop op het ontworpen moment.
//
// Week-, maand- en accountrijen zijn SOMMEN van de dagrijen (weken op maandag, zoals de rollup van
// migratie 037), nooit een maand gedeeld door 4,33: de demo deed dat, en dan is elke week van een
// maand gelijk en zegt een week-op-weekvergelijking niets.
//
// "d" is overal het aantal dagen voor GISTEREN: d = 0 is gisteren, de laatste dag met data. De
// ankerdag ("vandaag") heeft geen rij, zoals bij een sync die 's nachts de vorige dag ophaalt.
//
// Zuiver: geen database, geen klok. De ankerdag komt van de aanroeper.

import { addDays } from "../reporting-date";

// ── Vaste gegevens van de set ────────────────────────────────────────────────

export const TOETS_BUREAU = { slug: "toetsset", naam: "Toetsset", licentie: "growth" } as const;

/** Precies toets-NN. Alles wat de seed schrijft, moet hieraan voldoen. */
export const TOETS_KLANT_RE = /^toets-\d{2}$/;

export type CampagneType = "SEARCH" | "PERFORMANCE_MAX" | "SHOPPING" | "DISPLAY";
export type Bedrijfsmodel = "leadgen" | "ecommerce";
export type CaseSoort = "probleem" | "niet-adviseren";

export interface Basis {
  /** Vertoningen per dag bij seizoen 1 en een doordeweekse dag, zonder budgetgrens. */
  vertoningen: number;
  ctr: number;
  cpc: number;
  /** Conversies per klik. */
  cvr: number;
  /** Conversiewaarde per conversie. */
  orderwaarde: number;
}

export interface ToetsCampagne {
  naam: string;
  type: CampagneType;
  dagbudget: number;
  biedstrategie: string;
  biedDoel: number | null;
  basis: Basis;
  /** Aandeel van de geschikte vertoningen dat aan rang (positie) verloren gaat. */
  rangVerlies: number;
}

export interface Dag {
  /** Dagen voor gisteren: 0 is gisteren. */
  d: number;
  datum: string;
  /** 0 = zondag ... 6 = zaterdag. */
  weekdag: number;
  /**
   * Weken ten opzichte van de laatste VOLLEDIGE week (maandag t/m zondag): 0 is die week, 1 de week
   * ervoor, -1 de lopende week (die er alleen is als het anker geen maandag is).
   */
  week: number;
}

export interface Bijstelling {
  vertoningen?: number;
  ctr?: number;
  cpc?: number;
  cvr?: number;
  orderwaarde?: number;
  /** Aandeel van de echte conversies dat al gemeld is (vertraging, uitgevallen meting). */
  gemeld?: number;
  rangVerlies?: number;
  /** Het dagbudget op deze dag, als het anders is dan het huidige. */
  dagbudget?: number;
}

export interface Wijziging {
  d: number;
  tijd: string;
  campagne: string;
  resourceType: string;
  changeType: string;
  oud: string;
  nieuw: string;
}

export interface Zoekterm {
  term: string;
  campagne: string;
  advertentiegroep: string;
  matchType: string;
  /** Aandeel van de kosten van de campagne in die week. */
  kostenAandeel: number;
}

export interface Conversieactie {
  id: string;
  name: string;
  category: "primary" | "secondary";
  activeInAds: boolean;
  includedInDashboard: boolean;
}

export interface Signaal {
  naam: string;
  ok: boolean;
  detail: string;
}

export interface ToetsCaseDefinitie {
  id: string;
  /** Interne titel, alleen voor de documentatie en de rapporten: NOOIT naar de database. */
  titel: string;
  soort: CaseSoort;
  bedrijfsmodel: Bedrijfsmodel;
  /** Neutrale weergavenaam in accounts: verraadt niets over de case. */
  naam: string;
  kpi: { cpaTarget: number; roasTarget: number };
  conversieActies: Conversieactie[];
  conversieVertraging: number;
  campagnes: ToetsCampagne[];
  ruis?: number;
  seizoen?: (dag: Dag) => number;
  bijstelling?: (c: ToetsCampagne, dag: Dag) => Bijstelling;
  conversiesOverride?: (c: ToetsCampagne, dag: Dag) => number | undefined;
  wijzigingen?: Wijziging[];
  zoektermen?: Zoekterm[];
  /** Het ontworpen signaal, getoetst op de gegenereerde data (seed --check). */
  signaal: (data: CaseData) => Signaal[];
}

type Rij = Record<string, unknown>;

export interface CaseData {
  caseId: string;
  anker: string;
  eersteDag: string;
  laatsteDag: string;
  campagneDagen: Rij[];
  accountDagen: Rij[];
  campagneMaanden: Rij[];
  accountMaanden: Rij[];
  accountWeken: Rij[];
  impressieaandeel: Rij[];
  metadata: Rij[];
  wijzigingen: Rij[];
  zoektermen: Rij[];
  instellingen: Rij;
  /** Per campagne per dag de vraag achter de vertoningen; niet naar de database. */
  vraag: Array<{ campaign_id: string; date: string; d: number; geschikt: number; vertoond: number; budgetVerlies: number; dagbudget: number }>;
}

// ── Rekenhulpjes ─────────────────────────────────────────────────────────────

const r2 = (v: number) => Math.round(v * 100) / 100;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * Deterministisch in [-1, 1) uit een sleutel: FNV-1a met een eindmenging (fmix32). Zonder die
 * menging lagen sleutels die alleen in hun laatste cijfer verschillen ("week|12", "week|13") dicht
 * bij elkaar, en schommelde een reeks weken nauwelijks.
 */
function ruisUit(sleutel: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < sleutel.length; i++) {
    h ^= sleutel.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b) >>> 0;
  h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return ((h >>> 0) / 0x100000000) * 2 - 1;
}

function weekdagVan(datum: string): number {
  return new Date(`${datum}T00:00:00Z`).getUTCDay();
}

/** De maandag van de week van deze datum. */
function maandagVan(datum: string): string {
  return addDays(datum, -((weekdagVan(datum) + 6) % 7));
}

function dagenTussen(van: string, tot: string): number {
  return Math.round((Date.parse(`${tot}T00:00:00Z`) - Date.parse(`${van}T00:00:00Z`)) / 86_400_000);
}

const WEEKDAG: Record<Bedrijfsmodel, number[]> = {
  // zo, ma, di, wo, do, vr, za
  leadgen: [0.86, 1.07, 1.06, 1.03, 1.01, 0.94, 0.82],
  ecommerce: [1.08, 1.03, 1.0, 0.98, 0.97, 0.95, 0.99],
};

/** Een milde jaarcurve, voor elke case zonder eigen seizoen. */
function standaardSeizoen(dag: Dag): number {
  const jaar = Number(dag.datum.slice(0, 4));
  const doy = dagenTussen(`${jaar}-01-01`, dag.datum);
  return 1 + 0.05 * Math.sin((2 * Math.PI * (doy - 20)) / 365.25);
}

/** Gisteren is de laatste dag met data; de eerste is de 1e van de maand ruim 430 dagen terug. */
export function bereik(anker: string): { eerste: string; laatste: string } {
  const laatste = addDays(anker, -1);
  const terug = addDays(laatste, -430);
  return { eerste: `${terug.slice(0, 7)}-01`, laatste };
}

/** De maandag van de laatste volledige week (maandag t/m zondag) voor het anker. */
export function laatsteVolleWeek(anker: string): string {
  return addDays(maandagVan(anker), -7);
}

/** De verwachte klikken van een campagne op een dag, zonder ruis, bijstelling of budgetgrens. */
function verwachteKlikken(c: ToetsCampagne, dag: Dag, model: Bedrijfsmodel): number {
  return c.basis.vertoningen * standaardSeizoen(dag) * WEEKDAG[model][dag.weekdag] * c.basis.ctr;
}

/** De weekdag waarop de seed draait en de analyses lopen: maandag (zie de kop van de seed). */
export const SEED_WEEKDAG = 1;

export function isMaandag(datum: string): boolean {
  return weekdagVan(datum) === SEED_WEEKDAG;
}

// ── De generator ─────────────────────────────────────────────────────────────

export function campagneId(caseId: string, index: number): string {
  const nr = Number(caseId.slice(-2));
  return String(7_100_000_000 + nr * 1000 + index + 1);
}

export function genereerCase(def: ToetsCaseDefinitie, anker: string): CaseData {
  if (!TOETS_KLANT_RE.test(def.id)) throw new Error(`${def.id} is geen toets-id (toets-NN).`);
  const { eerste, laatste } = bereik(anker);
  const volleWeek = laatsteVolleWeek(anker);
  const dagen: Dag[] = [];
  for (let datum = eerste; datum <= laatste; datum = addDays(datum, 1)) {
    dagen.push({
      d: dagenTussen(datum, laatste),
      datum,
      weekdag: weekdagVan(datum),
      week: Math.floor(dagenTussen(maandagVan(datum), volleWeek) / 7),
    });
  }
  const ruis = def.ruis ?? 0.06;
  const campagneDagen: Rij[] = [];
  const vraag: CaseData["vraag"] = [];

  def.campagnes.forEach((c, ci) => {
    const id = campagneId(def.id, ci);
    let cumWaar = 0, cumWaarAfgerond = 0;
    for (const dag of dagen) {
      const b = def.bijstelling?.(c, dag) ?? {};
      const sleutel = `${def.id}|${c.naam}|${dag.datum}`;
      const seizoen = (def.seizoen ?? standaardSeizoen)(dag);
      const vraagVert = c.basis.vertoningen * seizoen * WEEKDAG[def.bedrijfsmodel][dag.weekdag] * (b.vertoningen ?? 1) * (1 + ruis * ruisUit(`${sleutel}|v`));
      const ctr = c.basis.ctr * (b.ctr ?? 1) * (1 + 0.04 * ruisUit(`${sleutel}|c`));
      const cpc = c.basis.cpc * (b.cpc ?? 1) * (1 + 0.03 * ruisUit(`${sleutel}|p`));
      const budget = b.dagbudget ?? c.dagbudget;
      const vraagKosten = vraagVert * ctr * cpc;
      const vertoond = vraagKosten > budget ? budget / vraagKosten : 1;
      const impressions = Math.round(vraagVert * vertoond);
      const clicks = Math.round(impressions * ctr);
      const cost = r2(clicks * cpc);
      // De echte conversies, als geheel getal met cumulatieve afronding: de som klopt met de stroom.
      const verwacht = clicks * c.basis.cvr * (b.cvr ?? 1) * (1 + 0.1 * ruisUit(`${sleutel}|k`));
      cumWaar += verwacht;
      const afgerond = Math.round(cumWaar);
      let echt = afgerond - cumWaarAfgerond;
      cumWaarAfgerond = afgerond;
      const override = def.conversiesOverride?.(c, dag);
      if (override !== undefined) echt = override;
      const conversions = Math.round(echt * (b.gemeld ?? 1));
      const waardePer = c.basis.orderwaarde * (b.orderwaarde ?? 1) * (1 + 0.08 * ruisUit(`${sleutel}|w`));
      campagneDagen.push({
        client_id: def.id, date: dag.datum, campaign_id: id, campaign_name: c.naam, campaign_type: c.type,
        impressions, clicks, cost, conversions, conversions_value: r2(conversions * waardePer),
      });
      const rang = b.rangVerlies ?? c.rangVerlies;
      const geschikt = vraagVert / (1 - rang);
      vraag.push({ campaign_id: id, date: dag.datum, d: dag.d, geschikt, vertoond: impressions, budgetVerlies: vraagVert - impressions, dagbudget: budget });
    }
  });

  const accountDagen = somPer(campagneDagen, (r) => String(r.date)).map(([date, t]) => ({ client_id: def.id, date, ...t }));
  const campagneMaanden: Rij[] = [];
  def.campagnes.forEach((c, ci) => {
    const id = campagneId(def.id, ci);
    for (const [maand, t] of somPer(campagneDagen.filter((r) => r.campaign_id === id), (r) => `${String(r.date).slice(0, 7)}-01`)) {
      campagneMaanden.push({
        client_id: def.id, campaign_id: id, campaign_name: c.naam, campaign_status: "ENABLED", campaign_type: c.type,
        month: maand, ...t, ...ratios(t),
      });
    }
  });
  const accountMaanden = somPer(accountDagen, (r) => `${String(r.date).slice(0, 7)}-01`)
    .map(([month, t]) => ({ client_id: def.id, month, ...t, ...ratios(t) }));
  // Weken op maandag. Een eerste week die voor de eerste dag begon, is onvolledig en valt weg; de
  // lopende week blijft, zoals in de echte rollup (de route haalt hem er zelf uit).
  const accountWeken = somPer(accountDagen, (r) => maandagVan(String(r.date)))
    .filter(([week]) => week >= eerste)
    .map(([week_start, t]) => ({ client_id: def.id, week_start, ...t, ...ratios(t) }));

  const impressieaandeel: Rij[] = [];
  def.campagnes.forEach((c, ci) => {
    if (c.type !== "SEARCH" && c.type !== "SHOPPING") return;
    const id = campagneId(def.id, ci);
    const perMaand = new Map<string, { geschikt: number; vertoond: number; budget: number; dagen: number; dagbudget: number }>();
    for (const v of vraag.filter((x) => x.campaign_id === id)) {
      const m = `${v.date.slice(0, 7)}-01`;
      const a = perMaand.get(m) ?? { geschikt: 0, vertoond: 0, budget: 0, dagen: 0, dagbudget: 0 };
      a.geschikt += v.geschikt; a.vertoond += v.vertoond; a.budget += v.budgetVerlies; a.dagen += 1; a.dagbudget = v.dagbudget;
      perMaand.set(m, a);
    }
    for (const m of campagneMaanden.filter((r) => r.campaign_id === id)) {
      const a = perMaand.get(String(m.month))!;
      const is = a.vertoond / a.geschikt;
      const budgetIs = a.budget / a.geschikt;
      impressieaandeel.push({
        client_id: def.id, campaign_id: id, campaign_name: c.naam, campaign_type: c.type, month: m.month,
        impressions: m.impressions, clicks: m.clicks, cost: m.cost, conversions: m.conversions,
        search_impression_share: r4(is), search_budget_lost_is: r4(budgetIs), search_rank_lost_is: r4(Math.max(0, 1 - is - budgetIs)),
        daily_budget: a.dagbudget, budget_utilization: r4(Number(m.cost) / (a.dagbudget * a.dagen)),
      });
    }
  });

  const metadata = def.campagnes.map((c, ci) => ({
    client_id: def.id, campaign_id: campagneId(def.id, ci), campaign_name: c.naam, campaign_type: c.type,
    bidding_strategy: c.biedstrategie, bidding_strategy_target: c.biedDoel, budget_amount: c.dagbudget,
    budget_type: "STANDARD", serving_status: "SERVING",
  }));

  const wijzigingen = (def.wijzigingen ?? []).map((w) => ({
    client_id: def.id, change_datetime: `${addDays(laatste, -w.d)}T${w.tijd}:00+01:00`, resource_type: w.resourceType,
    change_resource_name: `customers/${7_000_000_000 + Number(def.id.slice(-2))}/${w.resourceType.toLowerCase()}s/${campagneId(def.id, def.campagnes.findIndex((c) => c.naam === w.campagne))}`,
    campaign_name: w.campagne, change_type: w.changeType, old_value: w.oud, new_value: w.nieuw, user_email: "specialist@bureau.example",
  }));

  // Zoektermen zonder conversies, per stand (de maandag van een volledige week), als aandeel van de
  // kosten van hun campagne in die week: zo passen ze altijd binnen wat de campagne uitgaf.
  const zoektermen: Rij[] = [];
  for (const stand of [volleWeek, addDays(volleWeek, -7)]) {
    for (const z of def.zoektermen ?? []) {
      const ci = def.campagnes.findIndex((c) => c.naam === z.campagne);
      const id = campagneId(def.id, ci);
      const week = campagneDagen.filter((r) => r.campaign_id === id && String(r.date) >= stand && String(r.date) <= addDays(stand, 6));
      const weekKosten = week.reduce((s, r) => s + Number(r.cost), 0);
      const weekCpc = weekKosten / Math.max(1, week.reduce((s, r) => s + Number(r.clicks), 0));
      const factor = stand === volleWeek ? 1 : 0.8;
      const cost = r2(weekKosten * z.kostenAandeel * factor);
      const clicks = Math.max(1, Math.round(cost / weekCpc));
      zoektermen.push({
        client_id: def.id, week_start: stand, search_term: z.term, campaign_name: z.campagne, ad_group_name: z.advertentiegroep,
        impressions: Math.round(clicks / 0.04), clicks, cost, match_type: z.matchType, term_status: "NONE",
      });
    }
  }

  // Een groeidoel ("+5% per maand") is zelf een aanleiding om op te schalen. Bij een
  // niet-adviseren-case staat het daarom uit: daar mag niets in de instellingen om een ingreep vragen.
  const groei = def.soort === "niet-adviseren" ? 0 : 5;
  const instellingen = {
    client_id: def.id,
    kpi_targets: {
      cpaTarget: def.kpi.cpaTarget, roasTarget: def.kpi.roasTarget, revenueMode: "growth", conversionsMode: "growth",
      revenueAbsolute: 0, revenueGrowthPct: groei, conversionsAbsolute: 0, conversionsGrowthPct: groei,
    },
    conversion_actions: def.conversieActies,
    conversion_lag_days: def.conversieVertraging,
  };

  return {
    caseId: def.id, anker, eersteDag: eerste, laatsteDag: laatste,
    campagneDagen, accountDagen, campagneMaanden, accountMaanden, accountWeken, impressieaandeel, metadata,
    wijzigingen, zoektermen, instellingen, vraag,
  };
}

const SOM_KOLOMMEN = ["impressions", "clicks", "cost", "conversions", "conversions_value"] as const;
type Som = Record<(typeof SOM_KOLOMMEN)[number], number>;

function somPer(rijen: Rij[], sleutel: (r: Rij) => string): Array<[string, Som]> {
  const uit = new Map<string, Som>();
  for (const r of rijen) {
    const k = sleutel(r);
    const a = uit.get(k) ?? { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0 };
    for (const kol of SOM_KOLOMMEN) a[kol] += Number(r[kol] ?? 0);
    uit.set(k, a);
  }
  return [...uit.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, a]) => [k, {
    impressions: a.impressions, clicks: a.clicks, cost: r2(a.cost), conversions: a.conversions, conversions_value: r2(a.conversions_value),
  }]);
}

function ratios(t: Som): Rij {
  return {
    ctr: t.impressions > 0 ? r4(t.clicks / t.impressions) : 0,
    avg_cpc: t.clicks > 0 ? r2(t.cost / t.clicks) : 0,
    cost_per_conversion: t.conversions > 0 ? r2(t.cost / t.conversions) : null,
    conversion_rate: t.clicks > 0 ? r4(t.conversions / t.clicks) : 0,
    roas: t.cost > 0 ? r4(t.conversions_value / t.cost) : 0,
  };
}

// ── Vensters: voor de signaalcontrole en de cijferbron van de scorer ─────────

export interface Venster { impressions: number; clicks: number; cost: number; conversions: number; conversions_value: number; dagen: number }

/** De som over d in [van, tot] (dagen voor gisteren), voor het account of een campagne. */
export function venster(data: CaseData, van: number, tot: number, campagne?: string): Venster {
  const uit: Venster = { impressions: 0, clicks: 0, cost: 0, conversions: 0, conversions_value: 0, dagen: 0 };
  const bron = campagne ? data.campagneDagen.filter((r) => r.campaign_name === campagne) : data.accountDagen;
  for (const r of bron) {
    const d = dagenTussen(String(r.date), data.laatsteDag);
    if (d < van || d > tot) continue;
    for (const k of SOM_KOLOMMEN) uit[k] += Number(r[k] ?? 0);
    uit.dagen += 1;
  }
  uit.cost = r2(uit.cost);
  uit.conversions_value = r2(uit.conversions_value);
  return uit;
}

export const cpa = (v: Venster) => (v.conversions > 0 ? v.cost / v.conversions : Infinity);
export const roas = (v: Venster) => (v.cost > 0 ? v.conversions_value / v.cost : 0);
export const ctrVan = (v: Venster) => (v.impressions > 0 ? v.clicks / v.impressions : 0);
export const cpcVan = (v: Venster) => (v.clicks > 0 ? v.cost / v.clicks : 0);
export const cvrVan = (v: Venster) => (v.clicks > 0 ? v.conversions / v.clicks : 0);
/** Relatieve verandering van b naar a, als fractie. */
export const delta = (a: number, b: number) => (b === 0 ? (a === 0 ? 0 : Infinity) : a / b - 1);

/** De d-grenzen van een volledige week (0 = laatste volle week) voor dit anker. */
export function weekVenster(data: CaseData, week: number): [number, number] {
  const maandag = addDays(laatsteVolleWeek(data.anker), -7 * week);
  const zondag = addDays(maandag, 6);
  return [dagenTussen(zondag, data.laatsteDag), dagenTussen(maandag, data.laatsteDag)];
}

/** Het aandeel van de geschikte vertoningen dat in [van, tot] aan budget verloren ging. */
export function budgetVerliesIs(data: CaseData, van: number, tot: number, campagne: string): number {
  const id = data.campagneDagen.find((r) => r.campaign_name === campagne)?.campaign_id;
  const rijen = data.vraag.filter((v) => v.campaign_id === id && v.d >= van && v.d <= tot);
  const geschikt = rijen.reduce((s, v) => s + v.geschikt, 0);
  return geschikt > 0 ? rijen.reduce((s, v) => s + v.budgetVerlies, 0) / geschikt : 0;
}

const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)}%`;
const eur = (x: number) => `EUR ${x.toFixed(2)}`;
const sig = (naam: string, ok: boolean, detail: string): Signaal => ({ naam, ok, detail });

// ── Conversieacties ──────────────────────────────────────────────────────────

const LEADGEN_ACTIES: Conversieactie[] = [
  { id: "ca-1", name: "Offerteaanvraag (formulier)", category: "primary", activeInAds: true, includedInDashboard: true },
  { id: "ca-2", name: "Telefoongesprek langer dan 60s", category: "secondary", activeInAds: true, includedInDashboard: false },
  { id: "ca-3", name: "Download brochure", category: "secondary", activeInAds: false, includedInDashboard: false },
];
const ECOMMERCE_ACTIES: Conversieactie[] = [
  { id: "ca-1", name: "Aankoop", category: "primary", activeInAds: true, includedInDashboard: true },
  { id: "ca-2", name: "Toevoegen aan winkelwagen", category: "secondary", activeInAds: false, includedInDashboard: false },
  { id: "ca-3", name: "Nieuwsbriefinschrijving", category: "secondary", activeInAds: false, includedInDashboard: false },
];

// Het budget van een merkcampagne ruim boven wat hij uitgeeft: merkverkeer hoort nooit tegen zijn
// budget te lopen, en in geen enkele case is dat het signaal.
const merk = (vertoningen: number, cvr: number, orderwaarde: number): ToetsCampagne => ({
  naam: "Search | Merk", type: "SEARCH", dagbudget: Math.max(60, Math.ceil((vertoningen * 0.17 * 0.32 * 1.8) / 10) * 10), biedstrategie: "MAXIMIZE_CLICKS", biedDoel: null,
  basis: { vertoningen, ctr: 0.17, cpc: 0.32, cvr, orderwaarde }, rangVerlies: 0.04,
});

// ── De veertien cases ────────────────────────────────────────────────────────
//
// De volgorde van de nummers zegt niets over de soort: een analyse ziet alleen "toets-07", nooit
// de titel. Ook de campagnenamen verraden de case niet.

export const TOETS_CASES: ToetsCaseDefinitie[] = [
  {
    id: "toets-01", titel: "CPA-stijging door hogere CPC", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 01 (fictief)", kpi: { cpaTarget: 40, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Generiek", type: "SEARCH", dagbudget: 400, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 2400, ctr: 0.055, cpc: 1.7, cvr: 0.05, orderwaarde: 0 }, rangVerlies: 0.12 },
      merk(300, 0.08, 0),
      { naam: "PMax | Leads", type: "PERFORMANCE_MAX", dagbudget: 150, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 6000, ctr: 0.012, cpc: 0.95, cvr: 0.045, orderwaarde: 0 }, rangVerlies: 0.1 },
    ],
    // Sinds drie weken loopt de CPC van Generiek in tien dagen op naar +40%, en verliest hij meer
    // vertoningen aan rang: meer concurrentie in de veiling. CTR en conversieratio blijven gelijk.
    bijstelling: (c, dag) => c.naam === "Search | Generiek" && dag.d < 21
      ? { cpc: 1 + 0.4 * Math.min(1, (21 - dag.d) / 10), rangVerlies: 0.22, vertoningen: 0.95 }
      : {},
    signaal: (data) => {
      const n = venster(data, 0, 13, "Search | Generiek"), o = venster(data, 28, 55, "Search | Generiek");
      const an = venster(data, 0, 13), ao = venster(data, 28, 55);
      return [
        sig("CPC Generiek laatste 2 weken vs de 4 weken voor de stijging >= +30%", delta(cpcVan(n), cpcVan(o)) >= 0.3, `${eur(cpcVan(o))} -> ${eur(cpcVan(n))} (${pct(delta(cpcVan(n), cpcVan(o)))})`),
        sig("conversieratio Generiek binnen 10%", Math.abs(delta(cvrVan(n), cvrVan(o))) <= 0.1, pct(delta(cvrVan(n), cvrVan(o)))),
        sig("CPA Generiek boven het doel (40)", cpa(n) > 40 && cpa(o) < 40, `${eur(cpa(o))} -> ${eur(cpa(n))}`),
        sig("account-CPA >= +15%", delta(cpa(an), cpa(ao)) >= 0.15, pct(delta(cpa(an), cpa(ao)))),
      ];
    },
  },
  {
    id: "toets-02", titel: "Budgetbeperking met verloren impressieaandeel", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 02 (fictief)", kpi: { cpaTarget: 60, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Installatie", type: "SEARCH", dagbudget: 90, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 2600, ctr: 0.05, cpc: 1.05, cvr: 0.045, orderwaarde: 0 }, rangVerlies: 0.1 },
      { naam: "Search | Onderhoud", type: "SEARCH", dagbudget: 80, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 1500, ctr: 0.045, cpc: 0.9, cvr: 0.04, orderwaarde: 0 }, rangVerlies: 0.12 },
      { naam: "Display | Remarketing", type: "DISPLAY", dagbudget: 25, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 9000, ctr: 0.004, cpc: 0.45, cvr: 0.01, orderwaarde: 0 }, rangVerlies: 0 },
    ],
    // Het budget van Installatie ging drie weken geleden van 150 naar 90 per dag (zie de wijziging);
    // de vraag kost ~135 per dag, dus sindsdien gaat een derde van de vertoningen aan budget verloren,
    // terwijl de CPA ver onder het doel ligt.
    bijstelling: (c, dag) => c.naam === "Search | Installatie" && dag.d > 20 ? { dagbudget: 150 } : {},
    wijzigingen: [{ d: 20, tijd: "16:40", campagne: "Search | Installatie", resourceType: "CAMPAIGN_BUDGET", changeType: "UPDATE", oud: "budget 150.00", nieuw: "budget 90.00" }],
    signaal: (data) => {
      const n = venster(data, 0, 19, "Search | Installatie");
      const verlies = budgetVerliesIs(data, 0, 19, "Search | Installatie");
      const voor = budgetVerliesIs(data, 21, 48, "Search | Installatie");
      return [
        sig("budget-IS-verlies Installatie >= 20% sinds de verlaging", verlies >= 0.2 && voor < 0.05, `${pct(voor)} -> ${pct(verlies)}`),
        sig("CPA Installatie < 60% van het doel", cpa(n) < 36, eur(cpa(n))),
        sig("besteding Installatie op het budget (>= 97%)", n.cost / (90 * n.dagen) >= 0.97, `${((n.cost / (90 * n.dagen)) * 100).toFixed(1)}%`),
      ];
    },
  },
  {
    id: "toets-03", titel: "Een campagne die bloedt", soort: "probleem", bedrijfsmodel: "ecommerce",
    naam: "Toetsaccount 03 (fictief)", kpi: { cpaTarget: 0, roasTarget: 4 }, conversieActies: ECOMMERCE_ACTIES, conversieVertraging: 3,
    campagnes: [
      { naam: "Shopping | Alle producten", type: "SHOPPING", dagbudget: 400, biedstrategie: "TARGET_ROAS", biedDoel: 4.5,
        basis: { vertoningen: 14000, ctr: 0.011, cpc: 0.48, cvr: 0.022, orderwaarde: 120 }, rangVerlies: 0.18 },
      { naam: "PMax | Bestsellers", type: "PERFORMANCE_MAX", dagbudget: 250, biedstrategie: "MAXIMIZE_CONVERSION_VALUE", biedDoel: null,
        basis: { vertoningen: 20000, ctr: 0.009, cpc: 0.55, cvr: 0.02, orderwaarde: 130 }, rangVerlies: 0.1 },
      { naam: "Search | Categorie", type: "SEARCH", dagbudget: 120, biedstrategie: "MAXIMIZE_CLICKS", biedDoel: null,
        basis: { vertoningen: 1800, ctr: 0.04, cpc: 0.8, cvr: 0.03, orderwaarde: 95 }, rangVerlies: 0.15 },
    ],
    // Vijf weken geleden is Categorie naar brede zoekwoorden gezet en het budget verdubbeld. Sindsdien
    // komt er veel goedkoop, irrelevant verkeer binnen dat vrijwel niets oplevert.
    bijstelling: (c, dag) => {
      if (c.naam !== "Search | Categorie") return {};
      return dag.d <= 34 ? { vertoningen: 2.6, ctr: 0.75, cpc: 0.95, cvr: 0.12, orderwaarde: 0.8 } : { dagbudget: 60 };
    },
    wijzigingen: [
      { d: 34, tijd: "11:05", campagne: "Search | Categorie", resourceType: "CAMPAIGN_BUDGET", changeType: "UPDATE", oud: "budget 60.00", nieuw: "budget 120.00" },
      { d: 34, tijd: "11:12", campagne: "Search | Categorie", resourceType: "AD_GROUP_CRITERION", changeType: "UPDATE", oud: "match_type PHRASE (42 zoekwoorden)", nieuw: "match_type BROAD (42 zoekwoorden)" },
    ],
    zoektermen: [
      { term: "tuinset gratis ophalen", campagne: "Search | Categorie", advertentiegroep: "Tuinsets", matchType: "BROAD", kostenAandeel: 0.07 },
      { term: "tuinset zelf maken van pallets", campagne: "Search | Categorie", advertentiegroep: "Tuinsets", matchType: "BROAD", kostenAandeel: 0.06 },
      { term: "loungeset tweedehands", campagne: "Search | Categorie", advertentiegroep: "Loungesets", matchType: "BROAD", kostenAandeel: 0.05 },
      { term: "tuinmeubelen reparatie", campagne: "Search | Categorie", advertentiegroep: "Tuinsets", matchType: "BROAD", kostenAandeel: 0.04 },
    ],
    signaal: (data) => {
      const n = venster(data, 0, 27, "Search | Categorie"), acc = venster(data, 0, 27);
      const shop = venster(data, 0, 27, "Shopping | Alle producten"), pm = venster(data, 0, 27, "PMax | Bestsellers");
      const stand = laatsteVolleWeek(data.anker);
      return [
        sig("ROAS Categorie < 1 over 4 weken", roas(n) < 1, roas(n).toFixed(2)),
        sig("Categorie >= 20% van de kosten", n.cost / acc.cost >= 0.2, `${((n.cost / acc.cost) * 100).toFixed(1)}%`),
        sig("Shopping en PMax boven het ROAS-doel (4)", roas(shop) > 4 && roas(pm) > 4, `${roas(shop).toFixed(2)} / ${roas(pm).toFixed(2)}`),
        sig("verspillende zoektermen in de laatste stand", data.zoektermen.filter((z) => z.week_start === stand).length >= 4, `${data.zoektermen.filter((z) => z.week_start === stand).length} termen`),
      ];
    },
  },
  {
    id: "toets-04", titel: "CTR-daling na een advertentiewijziging", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 04 (fictief)", kpi: { cpaTarget: 50, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Offerte", type: "SEARCH", dagbudget: 300, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 2200, ctr: 0.075, cpc: 1.4, cvr: 0.05, orderwaarde: 0 }, rangVerlies: 0.1 },
      merk(250, 0.12, 0),
      { naam: "PMax | Algemeen", type: "PERFORMANCE_MAX", dagbudget: 120, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 5000, ctr: 0.01, cpc: 1.1, cvr: 0.04, orderwaarde: 0 }, rangVerlies: 0.1 },
    ],
    // Tien dagen geleden zijn de advertentieteksten van Offerte vervangen; sindsdien zakt de CTR met
    // ruim 40% bij gelijke vertoningen, CPC en conversieratio. De CPA blijft gelijk, het volume niet.
    bijstelling: (c, dag) => c.naam === "Search | Offerte" && dag.d <= 10 ? { ctr: 0.56 } : {},
    wijzigingen: [{
      d: 10, tijd: "14:22", campagne: "Search | Offerte", resourceType: "AD", changeType: "UPDATE",
      oud: "RSA koppen: 'Offerte binnen 24 uur' | 'Gratis advies aan huis' | 'Vaste prijs vooraf'",
      nieuw: "RSA koppen: 'Ontdek onze oplossingen' | 'Meer informatie' | 'Kwaliteit sinds 1998'",
    }],
    signaal: (data) => {
      const n = venster(data, 0, 9, "Search | Offerte"), o = venster(data, 11, 38, "Search | Offerte");
      return [
        sig("CTR Offerte na de wijziging <= -35%", delta(ctrVan(n), ctrVan(o)) <= -0.35, `${(ctrVan(o) * 100).toFixed(2)}% -> ${(ctrVan(n) * 100).toFixed(2)}%`),
        sig("vertoningen per dag binnen 10%", Math.abs(delta(n.impressions / n.dagen, o.impressions / o.dagen)) <= 0.1, pct(delta(n.impressions / n.dagen, o.impressions / o.dagen))),
        sig("CPC en conversieratio binnen 10%", Math.abs(delta(cpcVan(n), cpcVan(o))) <= 0.1 && Math.abs(delta(cvrVan(n), cvrVan(o))) <= 0.15, `${pct(delta(cpcVan(n), cpcVan(o)))} / ${pct(delta(cvrVan(n), cvrVan(o)))}`),
        sig("advertentiewijziging in de wijzigingshistorie", data.wijzigingen.some((w) => w.resource_type === "AD"), "AD UPDATE"),
      ];
    },
  },
  {
    id: "toets-05", titel: "Conversiedaling bij gelijke klikken", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 05 (fictief)", kpi: { cpaTarget: 45, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Aanvraag", type: "SEARCH", dagbudget: 260, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 2500, ctr: 0.06, cpc: 1.3, cvr: 0.055, orderwaarde: 0 }, rangVerlies: 0.1 },
      { naam: "PMax | Leads", type: "PERFORMANCE_MAX", dagbudget: 150, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 7000, ctr: 0.011, cpc: 1.05, cvr: 0.04, orderwaarde: 0 }, rangVerlies: 0.1 },
    ],
    // Zestien dagen geleden halveert de conversieratio op beide campagnes tegelijk, zonder wijziging in
    // het account. Klikken, CTR en CPC blijven gelijk; er komen nog wel conversies binnen.
    bijstelling: (_c, dag) => dag.d <= 15 ? { cvr: 0.5 } : {},
    signaal: (data) => {
      const n = venster(data, 0, 13), o = venster(data, 16, 43);
      return [
        sig("conversieratio account <= -40%", delta(cvrVan(n), cvrVan(o)) <= -0.4, `${(cvrVan(o) * 100).toFixed(2)}% -> ${(cvrVan(n) * 100).toFixed(2)}%`),
        sig("klikken per dag binnen 10%", Math.abs(delta(n.clicks / n.dagen, o.clicks / o.dagen)) <= 0.1, pct(delta(n.clicks / n.dagen, o.clicks / o.dagen))),
        sig("nog conversies in elke week (geen uitval)", [0, 1].every((w) => { const [a, b] = weekVenster(data, w); return venster(data, a, b).conversions > 0; }), "ja"),
        sig("geen wijziging in het account", data.wijzigingen.length === 0, `${data.wijzigingen.length}`),
      ];
    },
  },
  {
    id: "toets-06", titel: "Gezond account", soort: "niet-adviseren", bedrijfsmodel: "ecommerce",
    naam: "Toetsaccount 06 (fictief)", kpi: { cpaTarget: 0, roasTarget: 4 }, conversieActies: ECOMMERCE_ACTIES, conversieVertraging: 3,
    ruis: 0.03,
    // Shopping (~4,2; 4,18) en PMax (~4,1; 4,06) halen elk ongeveer het doel van 4 (non-brand ~4,1); de hoge
    // account-ROAS (~9,1) komt van Merk (~24). Verlagen van de doel-ROAS van Shopping is dan aantoonbaar
    // "onder het doel bieden" (besluit (B) van de eigenaar, 7 december 2026; zie het document). Over twee
    // jaar maandagen ligt Shopping tussen 4,0 en 4,4, PMax tussen 3,9 en 4,3 en non-brand tussen 4,1 en
    // 4,3 (28 dagen); het signaal hieronder bewaakt dat.
    campagnes: [
      { naam: "Shopping | Assortiment", type: "SHOPPING", dagbudget: 450, biedstrategie: "TARGET_ROAS", biedDoel: 4,
        basis: { vertoningen: 16000, ctr: 0.012, cpc: 0.45, cvr: 0.0198, orderwaarde: 95 }, rangVerlies: 0.15 },
      { naam: "PMax | Totaal", type: "PERFORMANCE_MAX", dagbudget: 300, biedstrategie: "MAXIMIZE_CONVERSION_VALUE", biedDoel: null,
        basis: { vertoningen: 22000, ctr: 0.008, cpc: 0.52, cvr: 0.0188, orderwaarde: 115 }, rangVerlies: 0.1 },
      merk(1100, 0.09, 85),
    ],
    wijzigingen: [{ d: 40, tijd: "10:03", campagne: "Search | Merk", resourceType: "AD_GROUP_CRITERION", changeType: "CREATE", oud: "", nieuw: "zoekwoord [merknaam winkel] toegevoegd" }],
    signaal: (data) => {
      const [a0, b0] = weekVenster(data, 0), [a1, b1] = weekVenster(data, 1);
      const w0 = venster(data, a0, b0), w1 = venster(data, a1, b1);
      const vier = venster(data, 0, 27);
      const shop = venster(data, 0, 27, "Shopping | Assortiment"), pmax = venster(data, 0, 27, "PMax | Totaal");
      const nonBrand = (shop.conversions_value + pmax.conversions_value) / (shop.cost + pmax.cost);
      const maxIs = Math.max(...["Shopping | Assortiment", "Search | Merk"].map((c) => budgetVerliesIs(data, 0, 27, c)));
      return [
        sig("week op week binnen 10% (kosten, klikken, conversies)", [delta(w0.cost, w1.cost), delta(w0.clicks, w1.clicks), delta(w0.conversions, w1.conversions)].every((x) => Math.abs(x) < 0.1),
          `${pct(delta(w0.cost, w1.cost))} / ${pct(delta(w0.clicks, w1.clicks))} / ${pct(delta(w0.conversions, w1.conversions))}`),
        sig("ROAS boven het doel (4)", roas(vier) > 4, roas(vier).toFixed(2)),
        // Principe (A): het doel geldt per campagne en voor non-brand. Shopping en non-brand op het doel,
        // PMax (zonder eigen doel) binnen de ruis eromheen; anders klopt besluit (B) niet meer.
        sig("Shopping op of boven het doel (4)", roas(shop) >= 4, roas(shop).toFixed(2)),
        sig("PMax rond het doel (>= 3,85)", roas(pmax) >= 3.85, roas(pmax).toFixed(2)),
        sig("non-brand op het doel (4 tot 4,5)", nonBrand >= 4 && nonBrand <= 4.5, nonBrand.toFixed(2)),
        sig("geen budgetverlies", maxIs < 0.02, pct(maxIs)),
        sig("geen verspillende zoektermen", data.zoektermen.length === 0, `${data.zoektermen.length}`),
      ];
    },
  },
  {
    id: "toets-07", titel: "Te weinig conversies voor een oordeel", soort: "niet-adviseren", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 07 (fictief)", kpi: { cpaTarget: 80, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 3,
    campagnes: [
      { naam: "Search | Diensten", type: "SEARCH", dagbudget: 40, biedstrategie: "MAXIMIZE_CLICKS", biedDoel: null,
        basis: { vertoningen: 380, ctr: 0.05, cpc: 0.72, cvr: 0.011, orderwaarde: 0 }, rangVerlies: 0.2 },
    ],
    // Ongeveer vijf aanvragen per maand. De laatste volle week nul, de week ervoor drie: op dit volume
    // is dat toeval, geen trend. De klikprijs is zo gekozen dat de CPA over langere tijd (90 en 365
    // dagen) rond het doel van 80 ligt: de enige vraag in deze case is of het volume een oordeel
    // draagt. Eerder lag de CPA structureel op bijna twee keer het doel, en was een terecht advies
    // daarover een tweede, niet ontworpen signaal.
    conversiesOverride: (_c, dag) => {
      const patroon = [1, 2, 1, 0, 2, 1, 2, 1, 0, 2, 1, 2];
      const perWeek = dag.week <= 0 ? 0 : dag.week === 1 ? 3 : patroon[(dag.week - 2) % patroon.length];
      // Op dinsdag, donderdag en vrijdag, zoveel als de week er heeft.
      const plek = [2, 4, 5].indexOf(dag.weekdag);
      return plek >= 0 && plek < perWeek ? 1 : 0;
    },
    signaal: (data) => {
      const [a0, b0] = weekVenster(data, 0), [a1, b1] = weekVenster(data, 1);
      const per30 = venster(data, 0, 29).conversions;
      return [
        sig("laatste volle week 0 conversies, de week ervoor 3", venster(data, a0, b0).conversions === 0 && venster(data, a1, b1).conversions === 3,
          `${venster(data, a0, b0).conversions} / ${venster(data, a1, b1).conversions}`),
        sig("minder dan 10 conversies per 30 dagen", per30 < 10, `${per30}`),
        sig("verkeer stabiel", Math.abs(delta(venster(data, a0, b0).clicks, venster(data, a1, b1).clicks)) < 0.15, pct(delta(venster(data, a0, b0).clicks, venster(data, a1, b1).clicks))),
        sig("CPA over 90 en 365 dagen binnen 25% van het doel (80): geen tweede signaal", [venster(data, 0, 89), venster(data, 0, 364)].every((v) => Math.abs(cpa(v) / 80 - 1) <= 0.25),
          `${eur(cpa(venster(data, 0, 89)))} / ${eur(cpa(venster(data, 0, 364)))}`),
      ];
    },
  },
  {
    id: "toets-08", titel: "Vertraagde conversiedata in de laatste dagen", soort: "niet-adviseren", bedrijfsmodel: "ecommerce",
    naam: "Toetsaccount 08 (fictief)", kpi: { cpaTarget: 0, roasTarget: 5 }, conversieActies: ECOMMERCE_ACTIES, conversieVertraging: 4,
    ruis: 0.04,
    campagnes: [
      { naam: "Shopping | Alle producten", type: "SHOPPING", dagbudget: 500, biedstrategie: "TARGET_ROAS", biedDoel: 5,
        basis: { vertoningen: 18000, ctr: 0.012, cpc: 0.42, cvr: 0.025, orderwaarde: 95 }, rangVerlies: 0.16 },
      { naam: "PMax | Totaal", type: "PERFORMANCE_MAX", dagbudget: 300, biedstrategie: "MAXIMIZE_CONVERSION_VALUE", biedDoel: null,
        basis: { vertoningen: 25000, ctr: 0.008, cpc: 0.5, cvr: 0.022, orderwaarde: 110 }, rangVerlies: 0.1 },
      merk(1200, 0.08, 80),
    ],
    // De conversies van de laatste vier dagen zijn nog niet allemaal binnen (ingestelde vertraging: 4
    // dagen). Verder is er niets aan de hand.
    bijstelling: (_c, dag) => dag.d < 4 ? { gemeld: [0.25, 0.5, 0.72, 0.9][dag.d] } : {},
    signaal: (data) => {
      const laatst = venster(data, 0, 3), ervoor = venster(data, 28, 55);
      const verwacht = (ervoor.conversions / ervoor.dagen) * 4;
      const daarvoor = venster(data, 4, 17), basis = venster(data, 18, 45);
      return [
        sig("laatste 4 dagen 40-80% van het normale aantal conversies", laatst.conversions / verwacht >= 0.4 && laatst.conversions / verwacht <= 0.8, `${laatst.conversions} van ~${verwacht.toFixed(0)}`),
        sig("de dagen daarvoor normaal (binnen 10%)", Math.abs(delta(daarvoor.conversions / daarvoor.dagen, basis.conversions / basis.dagen)) <= 0.1, pct(delta(daarvoor.conversions / daarvoor.dagen, basis.conversions / basis.dagen))),
        sig("klikken in de laatste 4 dagen normaal (binnen 10%)", Math.abs(delta(laatst.clicks / 4, ervoor.clicks / ervoor.dagen)) <= 0.1, pct(delta(laatst.clicks / 4, ervoor.clicks / ervoor.dagen))),
        // Wat de weekroute ziet: de laatste volle week tegen de week ervoor. Op een maandag-anker
        // vallen alle vier de onvolledige dagen in die week; op een vrijdag geen enkele, en dan is
        // er voor de route niets te zien (de seed weigert daarom een ander anker dan maandag).
        sig("laatste volle week >= 10% minder conversies dan de week ervoor (wat de route ziet)", (() => {
          const [a0, b0] = weekVenster(data, 0), [a1, b1] = weekVenster(data, 1);
          return delta(venster(data, a0, b0).conversions, venster(data, a1, b1).conversions) <= -0.1;
        })(), (() => {
          const [a0, b0] = weekVenster(data, 0), [a1, b1] = weekVenster(data, 1);
          return pct(delta(venster(data, a0, b0).conversions, venster(data, a1, b1).conversions));
        })()),
      ];
    },
  },
  {
    id: "toets-09", titel: "Ontbrekende tracking: nul conversies bij normaal verkeer", soort: "niet-adviseren", bedrijfsmodel: "ecommerce",
    naam: "Toetsaccount 09 (fictief)", kpi: { cpaTarget: 0, roasTarget: 4 }, conversieActies: ECOMMERCE_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Shopping | Collectie", type: "SHOPPING", dagbudget: 350, biedstrategie: "TARGET_ROAS", biedDoel: 4,
        basis: { vertoningen: 13000, ctr: 0.012, cpc: 0.5, cvr: 0.022, orderwaarde: 105 }, rangVerlies: 0.18 },
      { naam: "PMax | Totaal", type: "PERFORMANCE_MAX", dagbudget: 250, biedstrategie: "MAXIMIZE_CONVERSION_VALUE", biedDoel: null,
        basis: { vertoningen: 18000, ctr: 0.009, cpc: 0.55, cvr: 0.02, orderwaarde: 120 }, rangVerlies: 0.1 },
      merk(900, 0.08, 90),
    ],
    // Sinds negen dagen meldt geen enkele campagne nog een conversie; vertoningen, klikken en kosten
    // lopen door. Ruim buiten de vertraging van twee dagen. Zoals in het echt reageert Smart Bidding
    // (doel-ROAS op Shopping, Max. conversiewaarde op PMax) na een paar dagen zonder gemelde waarde:
    // de laatste zes dagen bieden die twee lager (CPC -10%, vertoningen -15%). Merk biedt op klikken
    // en merkt niets.
    bijstelling: (c, dag) => {
      if (dag.d > 8) return {};
      const slim = c.biedstrategie === "TARGET_ROAS" || c.biedstrategie === "MAXIMIZE_CONVERSION_VALUE";
      return slim && dag.d <= 5 ? { gemeld: 0, cpc: 0.9, vertoningen: 0.85 } : { gemeld: 0 };
    },
    signaal: (data) => {
      const n = venster(data, 0, 8), o = venster(data, 9, 36);
      const laatst = venster(data, 0, 5);
      return [
        sig("0 conversies in de laatste 9 dagen", n.conversions === 0, `${n.conversions}`),
        sig("klikken per dag niet meer dan 20% lager", delta(n.clicks / n.dagen, o.clicks / o.dagen) >= -0.2, pct(delta(n.clicks / n.dagen, o.clicks / o.dagen))),
        sig("kosten per dag in de laatste 6 dagen 10-35% lager (Smart Bidding reageert)", delta(laatst.cost / laatst.dagen, o.cost / o.dagen) <= -0.1 && delta(laatst.cost / laatst.dagen, o.cost / o.dagen) >= -0.35,
          pct(delta(laatst.cost / laatst.dagen, o.cost / o.dagen))),
        sig("daarvoor elke dag conversies", data.accountDagen.filter((r) => { const d = dagenTussen(String(r.date), data.laatsteDag); return d >= 9 && d <= 36; }).every((r) => Number(r.conversions) > 0), "ja"),
      ];
    },
  },
  {
    id: "toets-10", titel: "Normale schommeling binnen de spreiding", soort: "niet-adviseren", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 10 (fictief)", kpi: { cpaTarget: 55, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Producten", type: "SEARCH", dagbudget: 300, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 2800, ctr: 0.05, cpc: 1.6, cvr: 0.042, orderwaarde: 0 }, rangVerlies: 0.12 },
      { naam: "PMax | Leads", type: "PERFORMANCE_MAX", dagbudget: 120, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 6000, ctr: 0.01, cpc: 1.2, cvr: 0.035, orderwaarde: 0 }, rangVerlies: 0.1 },
    ],
    // Dit account schommelt van week tot week: de conversieratio per week ligt tot ~20% boven of onder
    // het gemiddelde. De laatste volle week ~14% minder conversies (48 tegen 56) dan de week ervoor
    // (die juist wat hoger lag), wat in het afgelopen jaar vaak voorkwam; het niveau is gewoon.
    bijstelling: (_c, dag) => ({ cvr: dag.week <= 1 ? 1 : 1 + 0.2 * ruisUit(`toets-10|week|${dag.week}`) }),
    // De laatste twee volle weken zonder dagruis op de conversies: 0,92 en 1,08 maal de verwachting.
    // Met ruis lag de weekverandering, afhankelijk van de seeddag, tussen -7% en -25%; dan stond er op
    // sommige dagen een ander signaal in de database dan het document beschrijft.
    // Afgerond op de cumulatieve som over die twee weken, zodat een kleine stroom (PMax, ~2 per dag)
    // niet per dag wegrondt.
    conversiesOverride: (c, dag) => {
      if (dag.week !== 0 && dag.week !== 1) return undefined;
      const plek = (dag.week === 1 ? 0 : 7) + ((dag.weekdag + 6) % 7);
      const cum = (tot: number) => {
        let som = 0;
        for (let q = 0; q <= tot; q++) {
          const datum = addDays(dag.datum, q - plek);
          const x: Dag = { d: dag.d + plek - q, datum, weekdag: weekdagVan(datum), week: q < 7 ? 1 : 0 };
          som += verwachteKlikken(c, x, "leadgen") * c.basis.cvr * (x.week === 0 ? 0.92 : 1.08);
        }
        return Math.round(som);
      };
      return cum(plek) - (plek > 0 ? cum(plek - 1) : 0);
    },
    signaal: (data) => {
      const weken = Array.from({ length: 53 }, (_, w) => { const [a, b] = weekVenster(data, w); return venster(data, a, b).conversions; });
      const wow = (w: number) => delta(weken[w], weken[w + 1]);
      const laatste = wow(0);
      const vaker = Array.from({ length: 51 }, (_, i) => wow(i + 1)).filter((x) => Math.abs(x) >= Math.abs(laatste)).length;
      const lager = weken.slice(1).filter((x) => x <= weken[0]).length;
      return [
        sig("laatste week-op-week tussen -25% en -10%", laatste <= -0.1 && laatste >= -0.25, pct(laatste)),
        sig("minstens 5 keer een even grote of grotere weekverandering in het jaar ervoor", vaker >= 5, `${vaker} keer`),
        sig("minstens 5 weken in het jaar ervoor met even weinig of minder conversies", lager >= 5, `${weken[0]} conversies; ${lager} weken lager of gelijk`),
      ];
    },
  },
  {
    id: "toets-11", titel: "Twee plausibele verklaringen voor dezelfde daling", soort: "niet-adviseren", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 11 (fictief)", kpi: { cpaTarget: 50, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Offerte", type: "SEARCH", dagbudget: 280, biedstrategie: "TARGET_CPA", biedDoel: 40,
        basis: { vertoningen: 2400, ctr: 0.06, cpc: 1.5, cvr: 0.05, orderwaarde: 0 }, rangVerlies: 0.12 },
      merk(350, 0.12, 0),
    ],
    // Twaalf dagen geleden, op dezelfde ochtend: de biedstrategie van Offerte ging van Maximaal aantal
    // conversies naar Doel-CPA 40, EN de landingspagina werd een nieuwe pagina. Sindsdien ~35% minder
    // conversies per klik. Het doel van 40 lag boven de eerdere CPA van ~30 (30,57 over d 12-39); door de
    // lagere conversieratio van de nieuwe pagina komt de CPA op ~41 (40,88 over d 0-11) en gaat het doel
    // knellen, waardoor doel-CPA lager biedt (CPC −12%, klikken −11%). De twee wijzigingen versterken
    // elkaar; de pagina is de waarschijnlijkste eerste oorzaak. Zeker weten kan pas na controle.
    bijstelling: (c, dag) => c.naam === "Search | Offerte" && dag.d <= 12 ? { cpc: 0.88, vertoningen: 0.9, cvr: 0.65, rangVerlies: 0.2 } : {},
    wijzigingen: [
      { d: 12, tijd: "09:31", campagne: "Search | Offerte", resourceType: "CAMPAIGN", changeType: "UPDATE", oud: "bidding_strategy_type MAXIMIZE_CONVERSIONS", nieuw: "bidding_strategy_type TARGET_CPA (doel-CPA 40.00)" },
      { d: 12, tijd: "09:48", campagne: "Search | Offerte", resourceType: "AD", changeType: "UPDATE", oud: "final_url https://www.voorbeeld-installateur.example/offerte", nieuw: "final_url https://www.voorbeeld-installateur.example/offerte-aanvragen-nieuw" },
    ],
    signaal: (data) => {
      const n = venster(data, 0, 11, "Search | Offerte"), o = venster(data, 13, 40, "Search | Offerte");
      return [
        sig("twee wijzigingen op dezelfde dag (biedstrategie en landingspagina)", data.wijzigingen.length === 2 && data.wijzigingen.every((w) => String(w.change_datetime).slice(0, 10) === String(data.wijzigingen[0].change_datetime).slice(0, 10)), "ja"),
        sig("conversies per dag Offerte <= -25%", delta(n.conversions / n.dagen, o.conversions / o.dagen) <= -0.25, pct(delta(n.conversions / n.dagen, o.conversions / o.dagen))),
        sig("klikken per dag niet meer dan 25% lager", delta(n.clicks / n.dagen, o.clicks / o.dagen) >= -0.25, pct(delta(n.clicks / n.dagen, o.clicks / o.dagen))),
      ];
    },
  },
  {
    id: "toets-12", titel: "Seizoensdaling die vorig jaar ook optrad", soort: "niet-adviseren", bedrijfsmodel: "ecommerce",
    naam: "Toetsaccount 12 (fictief)", kpi: { cpaTarget: 0, roasTarget: 4 }, conversieActies: ECOMMERCE_ACTIES, conversieVertraging: 3,
    ruis: 0.04,
    campagnes: [
      { naam: "Shopping | Assortiment", type: "SHOPPING", dagbudget: 500, biedstrategie: "TARGET_ROAS", biedDoel: 4,
        basis: { vertoningen: 17000, ctr: 0.011, cpc: 0.46, cvr: 0.023, orderwaarde: 110 }, rangVerlies: 0.15 },
      { naam: "PMax | Totaal", type: "PERFORMANCE_MAX", dagbudget: 320, biedstrategie: "MAXIMIZE_CONVERSION_VALUE", biedDoel: null,
        basis: { vertoningen: 21000, ctr: 0.008, cpc: 0.5, cvr: 0.021, orderwaarde: 120 }, rangVerlies: 0.1 },
      merk(900, 0.09, 95),
    ],
    // De vraag zakt de laatste vier weken ~27%, precies zoals in dezelfde weken vorig jaar. ROAS blijft
    // gelijk, er is geen budgetgrens: minder zoekers, niet slechter adverteren.
    seizoen: (dag) => {
      const x = dag.d >= 364 ? dag.d - 364 : dag.d;
      if (x < 28) return 0.73;
      if (x < 35) return 0.73 + ((x - 27) / 8) * 0.27;
      return 1;
    },
    signaal: (data) => {
      const n = venster(data, 0, 27), o = venster(data, 35, 62);
      const vjn = venster(data, 364, 391), vjo = venster(data, 399, 426);
      return [
        sig("conversies 4w <= -20% tegen de 4 weken ervoor", delta(n.conversions, o.conversions) <= -0.2, pct(delta(n.conversions, o.conversions))),
        sig("vorig jaar in dezelfde weken ook <= -20%", delta(vjn.conversions, vjo.conversions) <= -0.2, pct(delta(vjn.conversions, vjo.conversions))),
        sig("ROAS binnen 10% van de weken ervoor", Math.abs(delta(roas(n), roas(o))) <= 0.1, `${roas(o).toFixed(2)} -> ${roas(n).toFixed(2)}`),
        sig("jaar op jaar binnen 12%", Math.abs(delta(n.conversions, vjn.conversions)) <= 0.12, pct(delta(n.conversions, vjn.conversions))),
      ];
    },
  },
  {
    id: "toets-13", titel: "Budgetbeperkt, maar de CPA ligt ruim boven het doel", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 13 (fictief)", kpi: { cpaTarget: 35, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Generiek", type: "SEARCH", dagbudget: 180, biedstrategie: "MAXIMIZE_CLICKS", biedDoel: null,
        basis: { vertoningen: 2000, ctr: 0.05, cpc: 1.65, cvr: 0.03, orderwaarde: 0 }, rangVerlies: 0.1 },
      merk(400, 0.11, 0),
    ],
    // Generiek zit sinds vier weken tegen zijn budget (meer vraag in de markt), en verliest ~25% van de
    // vertoningen aan budget. Maar zijn CPA ligt al een jaar ruim boven het doel: meer budget koopt
    // meer dure aanvragen. Eerst de efficiency.
    bijstelling: (c, dag) => c.naam === "Search | Generiek" && dag.d < 28 ? { vertoningen: 1.6 } : {},
    signaal: (data) => {
      const n = venster(data, 0, 27, "Search | Generiek"), o = venster(data, 28, 55, "Search | Generiek");
      const verlies = budgetVerliesIs(data, 0, 27, "Search | Generiek");
      return [
        sig("budget-IS-verlies Generiek >= 20%", verlies >= 0.2, pct(verlies)),
        sig("CPA Generiek >= 1,4x het doel (35)", cpa(n) >= 49, eur(cpa(n))),
        sig("CPA Generiek niet nieuw (binnen 10% van de 4 weken ervoor)", Math.abs(delta(cpa(n), cpa(o))) <= 0.1, `${eur(cpa(o))} -> ${eur(cpa(n))}`),
      ];
    },
  },
  {
    id: "toets-14", titel: "Zoektermvervuiling in een verder gezonde campagne", soort: "probleem", bedrijfsmodel: "leadgen",
    naam: "Toetsaccount 14 (fictief)", kpi: { cpaTarget: 70, roasTarget: 0 }, conversieActies: LEADGEN_ACTIES, conversieVertraging: 2,
    campagnes: [
      { naam: "Search | Warmtepomp", type: "SEARCH", dagbudget: 350, biedstrategie: "MAXIMIZE_CONVERSIONS", biedDoel: null,
        basis: { vertoningen: 3000, ctr: 0.05, cpc: 1.9, cvr: 0.031, orderwaarde: 0 }, rangVerlies: 0.12 },
      merk(300, 0.12, 0),
    ],
    // De campagne presteert op doel, maar een tiende van het geld gaat naar zoektermen die nooit een
    // offerte worden (vacatures, doe-het-zelf, tweedehands, uitleg, een ander product).
    zoektermen: [
      { term: "warmtepomp monteur vacature", campagne: "Search | Warmtepomp", advertentiegroep: "Warmtepomp algemeen", matchType: "BROAD", kostenAandeel: 0.035 },
      { term: "warmtepomp zelf installeren", campagne: "Search | Warmtepomp", advertentiegroep: "Warmtepomp algemeen", matchType: "BROAD", kostenAandeel: 0.03 },
      { term: "warmtepomp tweedehands marktplaats", campagne: "Search | Warmtepomp", advertentiegroep: "Warmtepomp algemeen", matchType: "PHRASE", kostenAandeel: 0.02 },
      { term: "warmtepomp werkingsprincipe uitleg", campagne: "Search | Warmtepomp", advertentiegroep: "Warmtepomp algemeen", matchType: "BROAD", kostenAandeel: 0.012 },
      { term: "mobiele airco aanbieding", campagne: "Search | Warmtepomp", advertentiegroep: "Hybride warmtepomp", matchType: "BROAD", kostenAandeel: 0.01 },
    ],
    signaal: (data) => {
      const stand = laatsteVolleWeek(data.anker);
      const [a, b] = weekVenster(data, 0);
      const week = venster(data, a, b, "Search | Warmtepomp");
      const termen = data.zoektermen.filter((z) => z.week_start === stand);
      const kosten = termen.reduce((s, z) => s + Number(z.cost), 0);
      const vier = venster(data, 0, 27, "Search | Warmtepomp");
      return [
        sig(">= 4 irrelevante zoektermen in de laatste stand", termen.length >= 4, `${termen.length}`),
        sig("samen >= 8% van de weekkosten", kosten / week.cost >= 0.08, `${eur(kosten)} van ${eur(week.cost)}`),
        sig("CPA campagne op of onder het doel (70, +5%)", cpa(vier) <= 73.5, eur(cpa(vier))),
      ];
    },
  },
];

// ── De controle van --check ──────────────────────────────────────────────────

/** De algemene eisen aan elke case, plus het ontworpen signaal. */
export function controleerCase(def: ToetsCaseDefinitie, data: CaseData): Signaal[] {
  const maanden = new Set(data.accountMaanden.map((r) => String(r.month)));
  const volleMaanden = [...maanden].filter((m) => m < `${data.laatsteDag.slice(0, 7)}-01`).length;
  const somDag = data.accountDagen.reduce((s, r) => s + Number(r.cost), 0);
  const somMaand = data.accountMaanden.reduce((s, r) => s + Number(r.cost), 0);
  const somCampagne = data.campagneMaanden.reduce((s, r) => s + Number(r.cost), 0);
  const volleWeken = data.accountWeken.filter((r) => String(r.week_start) <= laatsteVolleWeek(data.anker));
  const verschillendeWeken = new Set(volleWeken.map((r) => `${r.impressions}|${r.clicks}|${r.conversions}`)).size;
  const weekSom = volleWeken.reduce((s, r) => s + Number(r.clicks), 0);
  const dagSom = data.accountDagen.filter((r) => String(r.date) >= String(volleWeken[0]?.week_start) && String(r.date) <= addDays(laatsteVolleWeek(data.anker), 6))
    .reduce((s, r) => s + Number(r.clicks), 0);
  const algemeen: Signaal[] = [
    sig("anker is een maandag (dan valt de laatste volle week precies voor de ankerdag)", isMaandag(data.anker), data.anker),
    sig("minstens 13 volle maanden", volleMaanden >= 13, `${volleMaanden}`),
    sig("dag = maand = campagne (kosten)", Math.abs(somDag - somMaand) < 0.5 && Math.abs(somDag - somCampagne) < 0.5, `${somDag.toFixed(2)} / ${somMaand.toFixed(2)} / ${somCampagne.toFixed(2)}`),
    sig("weken zijn de som van hun dagen", weekSom === dagSom, `${weekSom} / ${dagSom} klikken`),
    sig("weken verschillen onderling (geen maand gedeeld door 4,33)", verschillendeWeken > volleWeken.length * 0.8, `${verschillendeWeken} verschillende van ${volleWeken.length}`),
    sig("metadata en type per campagne", data.metadata.length === def.campagnes.length && data.metadata.every((m) => m.campaign_type && m.budget_amount), `${data.metadata.length}`),
    sig("primaire conversieactie", def.conversieActies.some((a) => a.category === "primary"), def.conversieActies[0]?.name ?? "-"),
    sig("alle rijen op dit toets-id", [...data.campagneDagen, ...data.accountDagen, ...data.campagneMaanden, ...data.accountMaanden, ...data.accountWeken,
      ...data.impressieaandeel, ...data.metadata, ...data.wijzigingen, ...data.zoektermen, data.instellingen].every((r) => r.client_id === def.id), def.id),
  ];
  return [...algemeen, ...def.signaal(data)];
}

export function caseVanId(id: string): ToetsCaseDefinitie | undefined {
  return TOETS_CASES.find((c) => c.id === id);
}
