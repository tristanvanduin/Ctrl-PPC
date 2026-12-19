// De tijdgrens van een terugtest: welke rijen en velden een analyse op peildatum P mag zien.
// Puur: geen database, geen klok. Uitleg en keuzes: docs/terugtest.md.
//
// Uit P volgen vier grenzen (de analyse draait op de ochtend van P, na de dagsync; bekend is alles
// tot en met gisteren):
//   dagTot       P-1                      date <= dagTot
//   weekStartTot P-7                      week_start <= weekStartTot (week W loopt W..W+6)
//   maandVoor    eerste van de maand van P  month < maandVoor
//   momentVoor   P 00:00 Amsterdam (ISO met offset)   tijdstempel < momentVoor
//
// TIJDREGELS legt per tabel vast hoe de grens op een lezing komt. Een tabel die er niet in staat,
// gooit in een terugtest (fail closed; lib/terugtest/client.ts). De dekkingstest
// (lib/terugtest/__tijdregels_dekking_test.ts) legt elke tabel die de Google-keten leest of
// schrijft tegen deze lijst.

import { addDays, dagBeginInAmsterdam } from "@/lib/reporting-date";

export interface Tijdgrenzen {
  peildatum: string;
  dagTot: string;
  weekStartTot: string;
  maandVoor: string;
  momentVoor: string;
}

export function tijdgrenzen(peildatum: string): Tijdgrenzen {
  const p = peildatum.slice(0, 10);
  return {
    peildatum: p,
    dagTot: addDays(p, -1),
    weekStartTot: addDays(p, -7),
    maandVoor: `${p.slice(0, 7)}-01`,
    momentVoor: dagBeginInAmsterdam(p),
  };
}

export type Soort =
  | "dag" | "week" | "maand" | "periode" | "moment" | "analyse" | "momentopname" | "afgeleid"
  | "configuratie" | "boekhouding" | "opvang" | "geblokkeerd";

export type Rij = Record<string, unknown>;

/** Een filter die de proxy na de select zet: [operator, kolom, waarde]. */
export type GrensFilter = ["lt" | "lte", string, string];

export interface Tijdregel {
  soort: Soort;
  /** De tijdkolom (dag, week, maand, periode, moment, momentopname). */
  kolom?: string;
  /** Extra filters naast die van de soort, bijv. implemented_at bij sop_hypothesis_tracking. */
  extra?: Array<["lt" | "lte", string, keyof Omit<Tijdgrenzen, "peildatum"> | "peildatum"]>;
  /**
   * Kolommen die de terugrol nodig heeft. Selecteert de query ze niet (en is het geen `*`), dan
   * voegt de proxy ze toe en haalt ze na de terugrol weer uit het resultaat.
   */
  nodig?: string[];
  /** Haalt de terugrol rijen weg? Dan mag een head/count-query niet (die ziet de rijen niet). */
  verwijdertRijen?: boolean;
  /** Velden die de stand van later dragen: op null of herberekend. Puur. */
  terugrol?: (rijen: Rij[], g: Tijdgrenzen, meld: (t: string) => void) => Rij[];
  /** Toegestane embeds (kolomlijst met haakjes). */
  embeds?: string[];
  /** Voor geblokkeerd: waarom. */
  reden?: string;
  /** Voor het rapport: de regel in woorden. */
  uitleg: string;
}

const isVanaf = (waarde: unknown, grens: string): boolean => {
  if (waarde === null || waarde === undefined || waarde === "") return false;
  const a = Date.parse(String(waarde));
  const b = Date.parse(grens);
  return Number.isFinite(a) && Number.isFinite(b) && a >= b;
};

/** Velden die ALTIJD de stand op het syncmoment dragen en geen ververste tijdstempel hebben. */
function altijdNull(velden: string[], wat: string) {
  return (rijen: Rij[], _g: Tijdgrenzen, meld: (t: string) => void): Rij[] => {
    if (rijen.length > 0) meld(`${wat}: ${velden.join(", ")} leeg gelaten (stand van het syncmoment, niet te dateren).`);
    return rijen.map((r) => {
      const uit = { ...r };
      for (const v of velden) if (v in uit) uit[v] = null;
      return uit;
    });
  };
}

/** Velden op null als de ververste tijdstempel van de rij op of na P ligt. */
function nullVanaf(tijdkolom: string, velden: string[], wat: string) {
  return (rijen: Rij[], g: Tijdgrenzen, meld: (t: string) => void): Rij[] => {
    let n = 0;
    const uit = rijen.map((r) => {
      if (!isVanaf(r[tijdkolom], g.momentVoor)) return r;
      n += 1;
      const kopie = { ...r };
      for (const v of velden) if (v in kopie) kopie[v] = null;
      return kopie;
    });
    if (n > 0) meld(`${wat}: ${velden.join(", ")} leeg gelaten op ${n} rij(en) gesynct na de peildatum.`);
    return uit;
  };
}

/** sop_tasks en sop_recommendations: geen statusgeschiedenis, dus herberekend per sop_type. */
export function terugrolStatusPerRun(rijen: Rij[], _g: Tijdgrenzen, meld: (t: string) => void): Rij[] {
  if (rijen.length === 0) return rijen;
  const laatste = new Map<string, string>();
  for (const r of rijen) {
    const t = String(r.sop_type ?? "");
    const d = String(r.analysis_date ?? "");
    if (d > (laatste.get(t) ?? "")) laatste.set(t, d);
  }
  meld("Status van eerdere taken en aanbevelingen herberekend (geen geschiedenis): de laatste run vóór de peildatum open, eerdere vervangen.");
  return rijen.map((r) => {
    if (!("status" in r)) return r;
    const l = laatste.get(String(r.sop_type ?? ""));
    return { ...r, status: String(r.analysis_date ?? "") === l ? "open" : "vervangen" };
  });
}

const HYPOTHESE_BESLUIT = ["accepted_at", "decided_at", "decided_by", "decision_reason"] as const;
const HYPOTHESE_UITKOMST = ["outcome", "result_met", "learning", "verdict_metrics", "evaluated_at"] as const;

export function terugrolHypothesen(rijen: Rij[], g: Tijdgrenzen, meld: (t: string) => void): Rij[] {
  let besluit = 0;
  let uitkomst = 0;
  const uit = rijen.map((r) => {
    const kopie = { ...r };
    const status = String(r.status ?? "pending");
    const geaccepteerdVoor = r.accepted_at != null && !isVanaf(r.accepted_at, g.momentVoor);
    const besloten = r.decided_at != null && !isVanaf(r.decided_at, g.momentVoor);
    const naP = isVanaf(r.accepted_at, g.momentVoor) || isVanaf(r.decided_at, g.momentVoor);
    const ongedateerd = status !== "pending" && !geaccepteerdVoor && !besloten;
    if (geaccepteerdVoor && isVanaf(r.decided_at, g.momentVoor)) {
      // Aangenomen vóór P, daarna (na P) nog een besluit: proposal-queue.tsx overschrijft bij een
      // latere afwijzing alleen decided_at. Op P was hij aangenomen: alleen het latere besluit weg.
      besluit += 1;
      kopie.status = "accepted";
      for (const v of ["decided_at", "decided_by", "decision_reason"]) if (v in kopie) kopie[v] = null;
    } else if (naP || ongedateerd) {
      besluit += 1;
      kopie.status = "pending";
      for (const v of HYPOTHESE_BESLUIT) if (v in kopie) kopie[v] = null;
    }
    const geevalueerdVoor = r.evaluated_at != null && !isVanaf(r.evaluated_at, g.momentVoor);
    const heeftUitkomst = r.outcome != null || r.learning != null || r.result_met != null || r.verdict_metrics != null;
    if (heeftUitkomst && !geevalueerdVoor) {
      uitkomst += 1;
      for (const v of HYPOTHESE_UITKOMST) if (v in kopie) kopie[v] = null;
    }
    // "completed" zonder evaluatie vóór P: op P was hij hooguit geaccepteerd.
    if (kopie.status === "completed" && !geevalueerdVoor) kopie.status = "accepted";
    return kopie;
  });
  if (besluit > 0) meld(`Hypothesen: ${besluit} besluit(en) van na de peildatum of zonder datum teruggezet naar pending.`);
  if (uitkomst > 0) meld(`Hypothesen: ${uitkomst} uitkomst(en) van na de peildatum of zonder datum leeg gelaten.`);
  return uit;
}

export function terugrolRapporten(rijen: Rij[], g: Tijdgrenzen): Rij[] {
  return rijen.map((r) => (isVanaf(r.updated_at, g.momentVoor) && "status" in r ? { ...r, status: "draft" } : r));
}

export function terugrolMetingen(rijen: Rij[], g: Tijdgrenzen): Rij[] {
  return rijen.map((r) =>
    isVanaf(r.measured_at, g.momentVoor) ? { ...r, measured_at: null, ...("measurement_result" in r ? { measurement_result: null } : {}) } : r,
  );
}

/** De laatste volle maand vóór P, als YYYY-MM-01. */
export function laatsteMaandVoor(g: Tijdgrenzen): string {
  const [y, m] = g.maandVoor.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 10);
}

const maandIndex = (iso: string): number => {
  const [y, m] = iso.slice(0, 7).split("-").map(Number);
  return y * 12 + (m - 1);
};

export function terugrolBeschikbaarheid(rijen: Rij[], g: Tijdgrenzen, meld: (t: string) => void): Rij[] {
  const grens = laatsteMaandVoor(g);
  let ingekort = 0;
  const uit: Rij[] = [];
  for (const r of rijen) {
    const vroegst = r.earliest_month ? String(r.earliest_month).slice(0, 10) : null;
    const laatst = r.latest_month ? String(r.latest_month).slice(0, 10) : null;
    if (vroegst && vroegst >= g.maandVoor) continue;
    if (!laatst || laatst <= grens) {
      uit.push(r);
      continue;
    }
    ingekort += 1;
    const kopie: Rij = { ...r, latest_month: grens };
    if (vroegst) {
      const oud = Number(r.months_available) || (maandIndex(laatst) - maandIndex(vroegst) + 1);
      const nieuw = maandIndex(grens) - maandIndex(vroegst) + 1;
      if ("months_available" in r) kopie.months_available = nieuw;
      if ("row_count" in r && r.row_count != null && oud > 0) kopie.row_count = Math.round((Number(r.row_count) * nieuw) / oud);
    }
    if ("is_partial" in r) kopie.is_partial = false;
    uit.push(kopie);
  }
  if (ingekort > 0) meld(`Databeschikbaarheid: ${ingekort} dimensie(s) ingekort tot ${grens.slice(0, 7)}; row_count is een benadering (evenredig).`);
  return uit;
}

/**
 * ads_campaign_metadata draagt de stand van het syncmoment (budget, biedstrategie, status). Wat een
 * vast kenmerk is (id, naam, type) blijft; de instellingen worden null. Een campagne die vóór P geen
 * kosten had, gaat eruit (zie `bekendeCampagnes` in lib/terugtest/client.ts).
 */
export const METADATA_INSTELLINGEN = ["budget_amount", "budget_type", "bidding_strategy", "bidding_strategy_target", "bidding_target_bron", "bidding_strategy_resource", "serving_status", "updated_at",
  // Pakket 1 (migratie 135): ook de stand van het syncmoment.
  "bidding_strategy_system_status", "primary_status", "primary_status_reasons", "experiment_type", "start_date_time", "end_date_time",
  "geo_target_positive", "geo_target_negative", "budget_explicitly_shared", "budget_period", "budget_recommended", "shopping_priority",
  "shopping_merchant_id", "shopping_feed_label"];

export function terugrolMetadata(rijen: Rij[], g: Tijdgrenzen, bekend: Set<string>, meld: (t: string) => void): Rij[] {
  let weg = 0;
  let leeg = 0;
  const uit: Rij[] = [];
  for (const r of rijen) {
    const id = r.campaign_id != null ? `id:${String(r.campaign_id)}` : null;
    const naam = r.campaign_name != null ? `naam:${String(r.campaign_name)}` : null;
    if (!(id && bekend.has(id)) && !(naam && bekend.has(naam))) {
      weg += 1;
      continue;
    }
    if (!isVanaf(r.updated_at, g.momentVoor)) {
      uit.push(r);
      continue;
    }
    leeg += 1;
    const kopie = { ...r };
    for (const v of METADATA_INSTELLINGEN) if (v in kopie) kopie[v] = null;
    uit.push(kopie);
  }
  if (leeg > 0) meld(`Campagne-instellingen: budget, biedstrategie en status leeg op ${leeg} campagne(s) (stand van na de peildatum).`);
  if (weg > 0) meld(`Campagne-instellingen: ${weg} campagne(s) zonder kosten vóór de peildatum weggelaten.`);
  return uit;
}

const MAAND = (kolom = "month"): Tijdregel => ({ soort: "maand", kolom, uitleg: `${kolom} < eerste van de maand van P` });

export const TIJDREGELS: Record<string, Tijdregel> = {
  // Dag
  ads_campaign_daily: { soort: "dag", kolom: "date", uitleg: "date <= P-1" },
  google_ads_product_performance: {
    soort: "dag", kolom: "date", uitleg: "date <= P-1; merchantvelden leeg (stand van het syncmoment)",
    terugrol: altijdNull(["mc_availability", "mc_price", "mc_sale_price"], "Productprestaties"),
  },
  google_ads_checkout_funnel: { soort: "dag", kolom: "date", uitleg: "date <= P-1" },
  // Week
  ads_account_weekly: { soort: "week", kolom: "week_start", uitleg: "week_start <= P-7 (alleen volle weken)" },
  ads_leading_indicators: { soort: "week", kolom: "week_start", uitleg: "week_start <= P-7" },
  // Maand
  ads_account_monthly: MAAND(),
  ads_campaign_monthly: {
    ...MAAND(), uitleg: "month < maand van P; campaign_status leeg als de rij na P gesynct is",
    nodig: ["created_at"],
    terugrol: nullVanaf("created_at", ["campaign_status"], "Campagnemaanden"),
  },
  ads_adgroup_monthly: MAAND(),
  ads_campaign_impression_share: {
    ...MAAND(), uitleg: "month < maand van P; daily_budget en budget_utilization leeg (created_at wordt bij een upsert niet ververst)",
    terugrol: altijdNull(["daily_budget", "budget_utilization"], "Impressieaandeel"),
  },
  ads_device_performance_monthly: MAAND(),
  // term_status (migratie 135) is de stand van het syncmoment (al toegevoegd of uitgesloten): leeg in een terugtest.
  ads_search_terms_monthly: { ...MAAND(), uitleg: "month < maand van P; term_status leeg", terugrol: altijdNull(["term_status"], "Zoektermen per maand") },
  ads_creative_performance: MAAND(),
  ads_audience_performance_monthly: MAAND(),
  ads_country_monthly: MAAND(),
  // De regio's binnen het land (maandanalyse stap 9, sinds de jury van 11 december 2026).
  ads_region_monthly: MAAND(),
  ads_network_performance_monthly: MAAND(),
  ads_product_performance_monthly: MAAND(),
  ads_keyword_performance_monthly: {
    ...MAAND(), uitleg: "month < maand van P; quality_score leeg als gesynct na P",
    // Migratie 134: de onderdelen en de bron gaan mee leeg (een rij gesynct na P kan de stand van na P dragen).
    nodig: ["synced_at"], terugrol: nullVanaf("synced_at", ["quality_score", "quality_score_bron", "creative_quality", "post_click_quality", "search_predicted_ctr"], "Zoekwoorden"),
  },
  ads_pmax_search_categories: MAAND(),
  // Blok C6 (migratie 127): de conversies per conversieactie per maand.
  ads_conversion_action_monthly: MAAND(),
  ads_account_yoy: MAAND(),
  ads_campaign_yoy: MAAND(),
  ads_country_yoy: MAAND(),
  ads_campaign_country_monthly: MAAND(),
  ads_asset_group_performance_monthly: {
    ...MAAND(), uitleg: "month < maand van P; asset_group_status leeg als gesynct na P",
    nodig: ["synced_at"], terugrol: nullVanaf("synced_at", ["asset_group_status"], "Assetgroepen"),
  },
  ads_pmax_asset_performance: {
    ...MAAND(), uitleg: "month < maand van P; performance_label leeg als gesynct na P",
    // primary_status en approval_status (migratie 135): ook de stand van het syncmoment.
    nodig: ["synced_at"], terugrol: nullVanaf("synced_at", ["performance_label", "primary_status", "approval_status"], "PMax-assets"),
  },
  ads_pmax_network_breakdown: MAAND(),
  ads_pmax_placements: MAAND(),
  // Gelezen door de volledigheidscontrole (lib/sync/volledigheid-lezen.ts, alleen min/max van de maand); in een terugtest
  // leest die niets, maar de regel staat er zodat een lezer die erbij komt de grens krijgt.
  ads_geo_performance_monthly: MAAND(),
  google_ads_rsa_assets: MAAND(),
  ads_video_placements: MAAND(),
  ads_portfolio_analysis: MAAND(),
  blended_account_monthly: MAAND(),
  ads_search_terms_wasteful: {
    soort: "maand", kolom: "week_start",
    uitleg: "maandstand (week_start = eerste van de maand) < maand van P; term_status leeg",
    terugrol: altijdNull(["term_status"], "Zoektermen"),
  },
  // Periode
  ads_ad_schedule_performance: { soort: "periode", kolom: "period_end", uitleg: "period_end <= P-1" },
  // Moment
  ads_change_history: { soort: "moment", kolom: "change_datetime", uitleg: "change_datetime < P 00:00" },
  // De maandanalyse leest hier of de laatste ophaal van de wijzigingsgeschiedenis afgekapt was
  // (lib/analysis/wijzigingen.ts): de laatste run vóór P.
  sync_runs: { soort: "moment", kolom: "started_at", uitleg: "started_at < P 00:00 (de laatste sync vóór de peildatum)" },
  sop_client_context: { soort: "moment", kolom: "created_at", uitleg: "created_at < P 00:00" },
  client_reports: {
    soort: "moment", kolom: "created_at", uitleg: "created_at < P 00:00; status draft als bijgewerkt na P",
    nodig: ["updated_at"], terugrol: (r, g) => terugrolRapporten(r, g),
  },
  agency_memory_events: {
    soort: "moment", kolom: "created_at", uitleg: "created_at < P 00:00",
    embeds: ["sprint_hypotheses(source)"],
  },
  sprint_hypotheses: {
    soort: "moment", kolom: "created_at",
    uitleg: "created_at < P 00:00; besluiten en uitkomsten van na P (of zonder datum) teruggezet",
    nodig: ["status", "accepted_at", "decided_at", "evaluated_at", "outcome", "result_met", "learning", "verdict_metrics"],
    terugrol: terugrolHypothesen,
  },
  sop_hypothesis_tracking: {
    soort: "moment", kolom: "created_at", extra: [["lt", "implemented_at", "momentVoor"]],
    uitleg: "created_at en implemented_at < P 00:00; metingen van na P leeg",
    nodig: ["measured_at"], terugrol: (r, g) => terugrolMetingen(r, g),
  },
  // Eerdere analyses
  sop_analysis_output: { soort: "analyse", uitleg: "analysis_date < P en created_at < P 00:00" },
  sop_insights: { soort: "analyse", uitleg: "analysis_date < P en created_at < P 00:00" },
  sop_recommendations: {
    soort: "analyse", uitleg: "analysis_date < P en created_at < P 00:00; status herberekend",
    nodig: ["sop_type", "analysis_date"], terugrol: terugrolStatusPerRun,
  },
  sop_tasks: {
    soort: "analyse", uitleg: "analysis_date < P en created_at < P 00:00; status herberekend",
    nodig: ["sop_type", "analysis_date"], terugrol: terugrolStatusPerRun,
  },
  agency_analysis_output: { soort: "analyse", uitleg: "analysis_date < P en created_at < P 00:00" },
  // Momentopnamen
  ads_campaign_metadata: {
    soort: "afgeleid",
    uitleg: "id, naam en type blijven; budget, biedstrategie en status leeg; alleen campagnes met kosten vóór P",
    nodig: ["campaign_id", "campaign_name", "updated_at"], verwijdertRijen: true,
  },
  ads_negative_keywords: { soort: "momentopname", kolom: "synced_at", uitleg: "synced_at < P 00:00 (stand van na P valt weg)" },
  // Migratie 143: de opslag en de koppelingen achter de view ads_negative_keywords. De lezer voor de conflictdetector van de
  // maandroute (lib/sync/uitsluitingen-opslag.ts, leesUitsluitingenInCampagnes) leest ze rechtstreeks; dezelfde regel.
  ads_negative_keywords_opslag: { soort: "momentopname", kolom: "synced_at", uitleg: "synced_at < P 00:00 (stand van na P valt weg)" },
  ads_negative_list_links: { soort: "momentopname", kolom: "synced_at", uitleg: "synced_at < P 00:00 (stand van na P valt weg)" },
  // Blok C6 (migratie 127): een actie die de sync pas na P zag, bestond voor de analyse van P niet. De
  // instellingen (primair, waarde) zijn de stand van het syncmoment: Google bewaart geen geschiedenis.
  ads_conversion_actions: { soort: "moment", kolom: "first_seen_at", uitleg: "first_seen_at < P 00:00; de instellingen zijn de stand van het syncmoment" },
  // Blok C-d (migratie 129): een klantfeit dat het bureau pas na P vastlegde, kende de analyse van P niet. Of het OP P
  // gold (geldig_vanaf, geldig_tot), toetst de leeslaag zelf met de peildatum (lib/memory/klantfeiten.ts, geldtOp).
  klantfeiten: { soort: "moment", kolom: "aangemaakt", uitleg: "aangemaakt < P 00:00; geldig op P (geldig_vanaf, geldig_tot) toetst de leeslaag" },
  // Pakket 1 (migratie 135): standen van het syncmoment zonder geschiedenis. Een stand van na P valt weg (dan "niet
  // gemeten"); de PMax-zoektermen zijn maandcijfers.
  ads_account_instellingen: { soort: "momentopname", kolom: "opgehaald_op", uitleg: "opgehaald_op < P 00:00 (stand van na P valt weg)" },
  ads_keyword_inventaris: { soort: "momentopname", kolom: "opgehaald_op", uitleg: "opgehaald_op < P 00:00 (stand van na P valt weg)" },
  ads_user_lists: { soort: "momentopname", kolom: "opgehaald_op", uitleg: "opgehaald_op < P 00:00 (stand van na P valt weg)" },
  ads_shopping_products: { soort: "momentopname", kolom: "opgehaald_op", uitleg: "opgehaald_op < P 00:00 (stand van na P valt weg)" },
  ads_pmax_search_terms_monthly: MAAND(),
  // Auto-Apply (migratie 141): de stand van het syncmoment, zonder geschiedenis. Een stand van na P valt weg.
  ads_auto_apply_abonnementen: { soort: "momentopname", kolom: "opgehaald_op", uitleg: "opgehaald_op < P 00:00 (stand van na P valt weg)" },
  // De advertenties (google_ads_ad_meta, met de beoordeling van migratie 135): de stand van het syncmoment.
  google_ads_ad_meta: { soort: "momentopname", kolom: "updated_at", uitleg: "updated_at < P 00:00 (stand van na P valt weg)" },
  client_sync_status: { soort: "momentopname", kolom: "updated_at", uitleg: "updated_at < P 00:00 (stand van na P valt weg)" },
  ads_dimension_availability: {
    soort: "afgeleid", uitleg: "ingekort tot de laatste volle maand vóór P (row_count evenredig benaderd)",
    nodig: ["earliest_month", "latest_month", "months_available", "row_count", "is_partial"], verwijdertRijen: true,
    terugrol: terugrolBeschikbaarheid,
  },
  // Configuratie: geen geschiedenis, de huidige stand
  client_settings: { soort: "configuratie", uitleg: "huidige stand" },
  // Geen moment-regel: client-settings.tsx upsert cpa en roas op één rij per metric met een vaste
  // valid_from (2000-01-01). created_at blijft de eerste invoegtijd en dateert target_value dus niet;
  // een filter op created_at liet een later gewijzigde waarde door en liet een doel dat pas na P is
  // ingesteld weg, terwijl client_settings.kpi_targets (dezelfde waarde) het wel doorgaf.
  client_targets: { soort: "configuratie", uitleg: "huidige stand (wordt per metric in place ge-upsert; created_at dateert de waarde niet)" },
  sop_client_config: { soort: "configuratie", uitleg: "huidige stand" },
  accounts: { soort: "configuratie", uitleg: "huidige stand" },
  agencies: { soort: "configuratie", uitleg: "huidige stand" },
  // lib/tenancy/klanten.ts (klantenlijst per bureau) leest visible_client_ids: de zichtbaarheid in de
  // navigatie, geen klantdata en geen cijfers.
  app_settings: { soort: "configuratie", uitleg: "huidige stand" },
  geo_clone_settings: { soort: "configuratie", uitleg: "huidige stand" },
  benchmark_sectors: { soort: "configuratie", uitleg: "huidige stand" },
  platform_beheerders: { soort: "configuratie", uitleg: "huidige stand" },
  user_roles: { soort: "configuratie", uitleg: "huidige stand" },
  user_clients: { soort: "configuratie", uitleg: "huidige stand" },
  user_agencies: { soort: "configuratie", uitleg: "huidige stand" },
  // De analysewachtrij (migratie 145): lib/analysis/wachtrij-route.ts kijkt vóór de handler of er NU een rij van deze klant
  // loopt (dan 409 draait_al). Geen klantdata en geen cijfers; een gelijktijdigheidscontrole van vandaag.
  analyse_wachtrij: { soort: "configuratie", uitleg: "huidige stand (loopt er nu een rij van deze klant)" },
  // Boekhouding: echt verbruik, echte tijd
  llm_usage: { soort: "boekhouding", uitleg: "echt verbruik (sop_type terugtest)" },
  // Opvang: geen rij in de database, lezen geeft leeg
  generation_jobs: { soort: "opvang", uitleg: "opgevangen; lezen geeft leeg" },
  generation_job_events: { soort: "opvang", uitleg: "opgevangen; lezen geeft leeg" },
  // Geblokkeerd
  fact_core: { soort: "geblokkeerd", reden: "het Google-pad leest de views, niet fact_core", uitleg: "geblokkeerd" },
  // In de keten via lib/auth/server.ts -> lib/tenancy/ai-vrijgave.ts -> lib/tenancy/aanmelden.ts; alleen het zelf
  // aanmelden schrijft hem, geen analyse leest of schrijft hem.
  voorwaarden_aanvaardingen: { soort: "geblokkeerd", reden: "alleen zelf aanmelden schrijft hem; geen analyse", uitleg: "geblokkeerd" },
  analysis_prepared_context: { soort: "geblokkeerd", reden: "cache met klantdata van een eerdere run", uitleg: "geblokkeerd" },
  second_opinion_runs: { soort: "geblokkeerd", reden: "de live audit-instellingen van een eerdere audit (lib/google-db/live-uitzondering.ts): een stand van na de peildatum", uitleg: "geblokkeerd" },
  merchant_product_snapshots: { soort: "geblokkeerd", reden: "live Merchant-stand, van na de peildatum", uitleg: "geblokkeerd" },
  eval_fixtures: { soort: "geblokkeerd", reden: "een terugtest legt niets vast", uitleg: "geblokkeerd" },
  quality_gate_observations: { soort: "geblokkeerd", reden: "beheerdata, niet voor een terugtest", uitleg: "geblokkeerd" },
  // De meldingen aan het platform (lib/notifications.ts): de maandroute meldt een weggevallen kern van de
  // cijferpoort, maar niet in een terugtest (peildatum); komt hij er toch, dan geblokkeerd.
  alerts_log: { soort: "geblokkeerd", reden: "meldingen aan het platform: een terugtest meldt niets", uitleg: "geblokkeerd" },
  client_files: { soort: "geblokkeerd", reden: "het bestand in Bestanden > SOP's (lib/analysis/sop-bestand.ts): een terugtest schrijft zijn uitvoer naar een eigen bestand, niet naar de klant", uitleg: "geblokkeerd" },
  agency_connections: { soort: "geblokkeerd", reden: "koppelingen: geen live aanroepen in een terugtest", uitleg: "geblokkeerd" },
  meta_app_gebruikers: { soort: "geblokkeerd", reden: "alleen Meta", uitleg: "geblokkeerd" },
  // Het geheugen van de automatische Google-ontdekking (migratie 124): beheerdata van vandaag, niet van P. Op het
  // analysepad alleen bereikbaar via lib/tenancy/klanten.ts (synckandidaten met alleenActief, dat de analyses niet
  // gebruiken).
  google_account_keuzes: { soort: "geblokkeerd", reden: "beheerdata van de automatische ontdekking, stand van vandaag", uitleg: "geblokkeerd" },
  google_ontdekking_stand: { soort: "geblokkeerd", reden: "beheerdata van de automatische ontdekking, stand van vandaag", uitleg: "geblokkeerd" },
  // De volledigheidscontrole (lib/sync/volledigheid-lezen.ts) leest hem; in een terugtest leest die niets (actieveTerugtest).
  google_dag_stand: { soort: "geblokkeerd", reden: "de stand van de dagopslag van vandaag (volledigheidscontrole), niet die van de peildatum", uitleg: "geblokkeerd" },
};

const PREFIX_GEBLOKKEERD = ["meta_", "linkedin_", "microsoft_"];

/** De regel van een tabel, of undefined (dan gooit de proxy). */
export function regelVoor(tabel: string): Tijdregel | undefined {
  const r = TIJDREGELS[tabel];
  if (r) return r;
  if (PREFIX_GEBLOKKEERD.some((p) => tabel.startsWith(p))) {
    return { soort: "geblokkeerd", reden: "alleen Google draait als terugtest", uitleg: "geblokkeerd (ander kanaal)" };
  }
  return undefined;
}

/** De filters die de proxy na de select zet. */
export function grensFilters(regel: Tijdregel, g: Tijdgrenzen): GrensFilter[] {
  const uit: GrensFilter[] = [];
  const k = regel.kolom;
  switch (regel.soort) {
    case "dag": uit.push(["lte", k!, g.dagTot]); break;
    case "week": uit.push(["lte", k!, g.weekStartTot]); break;
    case "maand": uit.push(["lt", k!, g.maandVoor]); break;
    case "periode": uit.push(["lte", k!, g.dagTot]); break;
    case "moment":
    case "momentopname": uit.push(["lt", k!, g.momentVoor]); break;
    case "analyse": uit.push(["lt", "analysis_date", g.peildatum], ["lt", "created_at", g.momentVoor]); break;
    default: break;
  }
  for (const [op, kolom, welke] of regel.extra ?? []) uit.push([op, kolom, g[welke]]);
  return uit;
}
