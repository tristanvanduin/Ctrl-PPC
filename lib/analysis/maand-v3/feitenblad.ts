// Het FEITENBLAD van de maandanalyse (blok B1 van de foutenlijst van 8 december; ontwerp fase 1,
// onderdeel 1). Code rekent elk getal uit dat een maandanalyse mag noemen, en elk getal krijgt een id.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de eerste echte maandrun (november 2026, run van 8 december) rekende het model zelf: sommen over
// een deel van de rijen, veranderingen uit afgeronde invoer, en labels die het zelf koos. Zo stond
// dezelfde ROAS-daling er als -95,7, -95,8 en -95,82 (exact: -95,68), werd een CPA-afstand tot het
// accountgemiddelde (+86,0%) een "stijging t.o.v. voorgaande maand" (de CPA DAALDE 31,4%), en
// noemde het "accountgemiddelde van 361,82" terwijl de account-CPA 356,84 was (foutenlijst GO4, GO5,
// GO10: #21, #23, #26, #29, #33, #59, #77). Het feitenblad draait dat om: de code rekent alles uit
// met één definitie per metriek, het model verwijst ernaar ({A12}) en de cijferpoort
// (cijferpoort.ts) weigert elk getal dat er niet op staat, met een verkeerd label of een verkeerde
// richting.
//
// ── WAT ERIN STAAT ──────────────────────────────────────────────────────────
//
// Het register van lib/eval/cijfercontrole.ts, gebouwd uit DEZELFDE rijen die de route aan het model
// geeft (geen nieuwe databronnen): per niveau (account, campagnetype, campagne, advertentiegroep,
// zoekterm, matchtype, advertentie, apparaat, netwerk, doelgroep, land, dag) de waarde, de verandering
// maand op maand en jaar op jaar (met dat label), de afstand tot het account, de eigen campagne en het
// gemiddelde segment, het aandeel, en sommen over 2, 3 en alle maanden. Daarbovenop:
//   - de spreiding over twaalf maanden t/m de focusmaand (laagste, mediaan, hoogste, de plaats van de
//     focusmaand, en de afstand tot de mediaan) voor kosten, conversies, waarde, CPA, ROAS en waarde
//     per conversie;
//   - de som over precies twaalf maanden;
//   - ranglijsten (L1..): campagnes op kosten, conversies, waarde, CPA en ROAS, zoektermen op kosten
//     en zoektermen zonder conversies op kosten. "De hoogste" mag alleen over nummer 1.
// Eén conversieratio: conversies/klikken. De opgeslagen kolom van Google (per interactie) gaat er
// bewust NIET in; in de run van 8 december stonden 0,79% en 0,81% voor dezelfde KPI in één zin (#23).
//
// ── IDS ─────────────────────────────────────────────────────────────────────
//
// Elk feit krijgt een id met een voorvoegsel per niveau (A account, T campagnetype, C campagne, AG
// advertentiegroep, Z zoekterm, K matchtype, AD advertentie, S apparaat, N netwerk, DG doelgroep,
// LD land, DAG dag van de week), genummerd in een vaste volgorde: dezelfde data geeft dezelfde ids,
// ook als de rijen anders binnenkomen. Periodes zijn P1 (focusmaand), P2 (vorige maand), P3 (dezelfde
// maand vorig jaar) en P4 (twaalf maanden), ranglijsten L1..Ln.
//
// ── WAT HET NIET IS ─────────────────────────────────────────────────────────
//
// Geen controle van de brondata zelf (review R14): een rekenfout in een sync-tabel gaat door. En de
// tabellen die de route met een limiet laadt (zoekwoorden 300 rijen, advertenties 100, doelgroepen
// 100) geven hier ook maar dat deel; de matchtypevergelijking is dan die van de geladen zoekwoorden,
// dezelfde die het model ziet (lib/analysis/maand-segmenten.ts).
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__feitenblad_test.ts.

import {
  bouwFeitenregister, maandPlus, metriekenVanTotalen, relatief,
  type Feit, type Feitenregister, type ImpressieAandeelRij, type Metriek, type Niveau, type Relatie, type SegmentRij, type Totalen,
} from "@/lib/eval/cijfercontrole";
import { median } from "@/lib/util/stats";

export interface BladFeit extends Feit {
  id: string;
}

export interface RanglijstLid {
  naam: string;
  waarde: number;
}

export interface Ranglijst {
  id: string;
  titel: string;
  niveau: Niveau;
  metriek: Metriek;
  periode: string;
  /** Alleen leden zonder conversies in de periode ("de duurste term zonder conversies"). */
  zonderConversies: boolean;
  /** Plaats 1 is de hoogste waarde. */
  leden: RanglijstLid[];
}

export interface Periodefeit {
  id: string;
  tekst: string;
}

export interface FeitenBlad {
  focusMaand: string;
  vorigeMaand: string;
  jaarEerder: string;
  /** "2025-12..2026-11": de twaalf maanden t/m de focusmaand. */
  venster12: string;
  valuta: string | null;
  /** Alle feiten, met id, in vaste volgorde. */
  feiten: BladFeit[];
  perId: Map<string, BladFeit>;
  /** Het register waartegen de cijferpoort toetst: dezelfde feiten, met de index en de entiteiten. */
  register: Feitenregister;
  lijsten: Ranglijst[];
  periodes: Periodefeit[];
  /** De spreidingsfeiten (laagste, mediaan, hoogste, afstand tot de mediaan) met de plaats van de focusmaand. */
  spreiding: SpreidingOverzicht[];
}

export interface SpreidingOverzicht {
  metriek: Metriek;
  laagsteId: string;
  mediaanId: string;
  hoogsteId: string;
  afstandId: string | null;
  /** 1 = de laagste maand van de twaalf. */
  plaats: number;
  van: number;
}

type Rij = Record<string, unknown>;

/** De rijen die de maandroute al geladen heeft; elke bron mag leeg zijn. */
export interface FeitenInvoer {
  focusMaand: string;
  valuta: string | null;
  account: readonly Rij[];
  campagnes: readonly Rij[];
  /** Voor het campagnetype als de maandrij het niet heeft. */
  campagneMeta?: readonly Rij[];
  advertentiegroepen?: readonly Rij[];
  /** ads_search_terms_monthly (focusmaand en de maand ervoor). Heeft geen conversiewaarde. */
  zoektermen?: readonly Rij[];
  zoekwoorden?: readonly Rij[];
  advertenties?: readonly Rij[];
  apparaten?: readonly Rij[];
  netwerken?: readonly Rij[];
  doelgroepen?: readonly Rij[];
  landen?: readonly Rij[];
  schema?: readonly Rij[];
  impressieAandeel?: readonly Rij[];
  /** ads_product_performance_monthly. */
  producten?: readonly Rij[];
  /**
   * De verspillende zoektermen van de focusmaand zoals stap 7 ze krijgt (ads_search_terms_wasteful, per
   * term, campagne en advertentiegroep opgeteld): een andere tabel dan de maandtabel, met eigen sommen.
   * Wat het model daaruit letterlijk overneemt, staat zo ook op het blad.
   */
  verspildeTermen?: readonly Rij[];
  /** Ingestelde doelen (client_targets, resolveTargets): metriek -> doelwaarde. Alleen cpa en roas tellen. */
  doelen?: Readonly<Record<string, number>>;
}

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const opt = (v: unknown): number | null => (v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const maandVan = (v: unknown): string => s(v).slice(0, 7);
const isMaand = (p: string): boolean => /^\d{4}-\d{2}$/.test(p);

// ── Van rijen naar segmentrijen ─────────────────────────────────────────────

function telRijenOp(
  rijen: readonly Rij[],
  sleutel: (r: Rij) => { niveau: Niveau; naam: string; periode: string; campagne?: string | null; type?: string | null } | null,
): SegmentRij[] {
  const per = new Map<string, SegmentRij>();
  for (const r of rijen) {
    const k = sleutel(r);
    if (!k || !k.naam || !k.periode) continue;
    const id = `${k.niveau}|${k.naam}|${k.campagne ?? ""}|${k.periode}`;
    const t = per.get(id) ?? { niveau: k.niveau, naam: k.naam, periode: k.periode, campagne: k.campagne ?? null, type: k.type ?? null, kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += n(r.cost);
    t.conversies += n(r.conversions);
    t.waarde += n(r.conversions_value);
    t.klikken += n(r.clicks);
    t.vertoningen += n(r.impressions);
    if (!t.type && k.type) t.type = k.type;
    per.set(id, t);
  }
  return [...per.values()];
}

/** Niveaus waarvan de bron geen conversiewaarde heeft: waarde, ROAS en waarde per conversie zijn daar geen feit. */
const ZONDER_WAARDE: ReadonlySet<Niveau> = new Set<Niveau>(["zoekterm"]);

export function segmentRijenUit(invoer: FeitenInvoer): SegmentRij[] {
  const typeVan = new Map<string, string>();
  for (const m of invoer.campagneMeta ?? []) {
    const naam = s(m.campaign_name);
    if (naam && s(m.campaign_type)) typeVan.set(naam, s(m.campaign_type).toUpperCase());
  }
  const maand = (r: Rij) => maandVan(r.month);
  return [
    ...telRijenOp(invoer.account, (r) => ({ niveau: "account", naam: "account", periode: maand(r) })),
    ...telRijenOp(invoer.campagnes, (r) => ({
      niveau: "campagne", naam: s(r.campaign_name), periode: maand(r),
      type: (s(r.campaign_type) || typeVan.get(s(r.campaign_name)) || "").toUpperCase() || null,
    })),
    ...telRijenOp(invoer.advertentiegroepen ?? [], (r) => ({ niveau: "advertentiegroep", naam: s(r.ad_group_name), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.zoektermen ?? [], (r) => ({ niveau: "zoekterm", naam: s(r.search_term).toLowerCase(), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.zoekwoorden ?? [], (r) => ({ niveau: "zoekwoordtype", naam: s(r.match_type).toUpperCase(), periode: maand(r) })),
    ...telRijenOp(invoer.advertenties ?? [], (r) => ({ niveau: "advertentie", naam: s(r.ad_id), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.apparaten ?? [], (r) => ({
      niveau: "apparaat", naam: s(r.device).toUpperCase(), periode: maand(r),
      campagne: s(r.level).toLowerCase() === "campaign" ? s(r.campaign_name) || null : null,
    })),
    // Per campagne én opgeteld over het account, zoals scripts/cijfercontrole/cijfercontrole-analyse.ts.
    ...telRijenOp(invoer.netwerken ?? [], (r) => ({ niveau: "netwerk", naam: s(r.network_type).toUpperCase(), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.netwerken ?? [], (r) => ({ niveau: "netwerk", naam: s(r.network_type).toUpperCase(), periode: maand(r) })),
    ...telRijenOp((invoer.doelgroepen ?? []).filter((r) => s(r.audience_name) !== ""), (r) => ({ niveau: "doelgroep", naam: s(r.audience_name), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    ...telRijenOp(invoer.landen ?? [], (r) => ({ niveau: "land", naam: s(r.country_code).toUpperCase(), periode: maand(r) })),
    ...telRijenOp(invoer.producten ?? [], (r) => ({ niveau: "product", naam: s(r.product_title) || s(r.product_id), campagne: s(r.campaign_name) || null, periode: maand(r) })),
    // Het uurschema heeft één periode (geen maanden): per dag, over het account.
    ...telRijenOp(invoer.schema ?? [], (r) => ({
      niveau: "dag", naam: s(r.day_of_week).toUpperCase(),
      periode: s(r.period_start) && s(r.period_end) ? `${s(r.period_start).slice(0, 10)}..${s(r.period_end).slice(0, 10)}` : "",
    })),
  ];
}

function impressieAandeelUit(rijen: readonly Rij[]): ImpressieAandeelRij[] {
  return rijen.map((r) => ({
    campagne: s(r.campaign_name),
    periode: maandVan(r.month),
    is: opt(r.search_impression_share),
    isBudget: opt(r.search_budget_lost_is),
    isRang: opt(r.search_rank_lost_is),
    benutting: opt(r.budget_utilization),
    dagbudget: opt(r.daily_budget),
  })).filter((r) => r.campagne && isMaand(r.periode));
}

// ── Spreiding en de som over twaalf maanden ─────────────────────────────────

const SPREIDING_METRIEKEN: Metriek[] = ["kosten", "conversies", "waarde", "cpa", "roas", "aov"];
/** Onder dit aantal maanden in het venster is er geen spreiding (zelfde grens als lib/analysis/maandreeks.ts). */
export const MIN_MAANDEN_SPREIDING = 6;

interface Extra { feiten: Feit[]; spreiding: Array<Omit<SpreidingOverzicht, "laagsteId" | "mediaanId" | "hoogsteId" | "afstandId"> & { sleutels: [string, string, string, string | null] }> }

function accountPerMaand(rijen: readonly SegmentRij[]): Map<string, Totalen> {
  const per = new Map<string, Totalen>();
  for (const r of rijen) {
    if (r.niveau !== "account" || !isMaand(r.periode)) continue;
    const t = per.get(r.periode) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde; t.klikken += r.klikken; t.vertoningen += r.vertoningen;
    per.set(r.periode, t);
  }
  return per;
}

const feitSleutel = (f: Pick<Feit, "niveau" | "naam" | "campagne" | "metriek" | "relatie" | "periode" | "basis">) =>
  `${f.niveau}|${f.naam}|${f.campagne ?? ""}|${f.metriek}|${f.relatie}|${f.periode}|${f.basis ?? ""}`;

export const BASIS_LAAGSTE = "laagste maand van 12";
export const BASIS_HOOGSTE = "hoogste maand van 12";
export const BASIS_MEDIAAN = "mediaan van 12 maanden";

export const BASIS_DOEL = "ingesteld doel";

/**
 * De ingestelde doelen (client_targets) als feit: de doelwaarde en de afstand van de focusmaand tot
 * het doel. Geen prognose: een verwachting is geen doel (#31, "vs. target 831" zonder ingesteld doel).
 */
function doelFeiten(per: Map<string, Totalen>, focus: string, doelen: Readonly<Record<string, number>>): Feit[] {
  const uit: Feit[] = [];
  const nu = per.get(focus);
  for (const [metriek, soort] of [["cpa", "bedrag"], ["roas", "ratio"]] as const) {
    const doel = doelen[metriek];
    if (!Number.isFinite(doel) || !(doel > 0)) continue;
    uit.push({ soort, metriek, relatie: "waarde", periode: focus, niveau: "account", naam: "account", waarde: doel, basis: BASIS_DOEL });
    const w = nu ? metriekenVanTotalen(nu).find(([m]) => m === metriek)?.[2] ?? null : null;
    const afstand = relatief(w, doel);
    if (afstand !== null) uit.push({ soort: "percentage", metriek, relatie: "doel", periode: focus, niveau: "account", naam: "account", waarde: afstand, basis: BASIS_DOEL });
  }
  return uit;
}

function extraAccountFeiten(rijen: readonly SegmentRij[], focus: string, doelen: Readonly<Record<string, number>> = {}): Extra {
  const per = accountPerMaand(rijen);
  const venster = Array.from({ length: 12 }, (_, i) => maandPlus(focus, -11 + i)).filter((m) => per.has(m));
  const periode = `${maandPlus(focus, -11)}..${focus}`;
  const feiten: Feit[] = doelFeiten(per, focus, doelen);
  const spreiding: Extra["spreiding"] = [];
  if (venster.length === 12) {
    // De som over precies twaalf maanden; het register telt alleen 2, 3 en alle maanden op.
    const som: Totalen = { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
    for (const m of venster) { const t = per.get(m)!; for (const k of ["kosten", "conversies", "waarde", "klikken", "vertoningen"] as const) som[k] += t[k]; }
    for (const [metriek, soort, w] of metriekenVanTotalen(som)) {
      if (w !== null) feiten.push({ soort, metriek, relatie: "waarde", periode, niveau: "account", naam: "account", waarde: w, basis: "som van 12 maanden" });
    }
  }
  if (venster.length >= MIN_MAANDEN_SPREIDING && per.has(focus)) {
    const waardeVan = (m: string, metriek: Metriek) => metriekenVanTotalen(per.get(m)!).find(([x]) => x === metriek) ?? null;
    for (const metriek of SPREIDING_METRIEKEN) {
      const punten = venster
        .map((m) => ({ m, w: waardeVan(m, metriek)?.[2] ?? null }))
        .filter((p): p is { m: string; w: number } => p.w !== null);
      const focusPunt = punten.find((p) => p.m === focus);
      if (punten.length < MIN_MAANDEN_SPREIDING || !focusPunt) continue;
      const soort = waardeVan(focus, metriek)![1];
      const laag = punten.reduce((a, b) => (b.w < a.w ? b : a));
      const hoog = punten.reduce((a, b) => (b.w > a.w ? b : a));
      const med = median(punten.map((p) => p.w))!;
      const plaats = 1 + punten.filter((p) => p.w < focusPunt.w).length;
      const basisFeit = (basis: string, w: number): Feit => ({ soort, metriek, relatie: "waarde", periode, niveau: "account", naam: "account", waarde: w, basis });
      const fl = basisFeit(BASIS_LAAGSTE, laag.w);
      const fm = basisFeit(BASIS_MEDIAAN, med);
      const fh = basisFeit(BASIS_HOOGSTE, hoog.w);
      const afstand = relatief(focusPunt.w, med);
      const fa: Feit | null = afstand === null ? null : { soort: "percentage", metriek, relatie: "vs_gemiddelde", periode: focus, niveau: "account", naam: "account", waarde: afstand, basis: BASIS_MEDIAAN };
      feiten.push(fl, fm, fh, ...(fa ? [fa] : []));
      spreiding.push({ metriek, plaats, van: punten.length, sleutels: [feitSleutel(fl), feitSleutel(fm), feitSleutel(fh), fa ? feitSleutel(fa) : null] });
    }
  }
  return { feiten, spreiding };
}

export const BASIS_VERSPILD = "ads_search_terms_wasteful";

function verspildeTermFeiten(rijen: readonly Rij[], focus: string): Feit[] {
  const uit: Feit[] = [];
  for (const r of rijen) {
    const naam = s(r.search_term).toLowerCase();
    if (!naam) continue;
    const basis = { relatie: "waarde" as const, periode: focus, niveau: "zoekterm" as const, naam, campagne: s(r.campaign_name) || undefined, basis: BASIS_VERSPILD };
    uit.push({ ...basis, soort: "bedrag", metriek: "kosten", waarde: n(r.cost) });
    uit.push({ ...basis, soort: "aantal", metriek: "conversies", waarde: n(r.conversions) });
  }
  return uit;
}

// ── Ids ─────────────────────────────────────────────────────────────────────

const VOORVOEGSEL: Record<Niveau, string> = {
  account: "A", campagnetype: "T", campagne: "C", advertentiegroep: "AG", zoekterm: "Z", zoekwoordtype: "K",
  advertentie: "AD", apparaat: "S", netwerk: "N", doelgroep: "DG", land: "LD", regio: "RG", dag: "DAG", product: "PR",
};
const NIVEAU_VOLGORDE: Niveau[] = ["account", "campagnetype", "campagne", "advertentiegroep", "zoekwoordtype", "zoekterm", "advertentie", "product", "apparaat", "netwerk", "doelgroep", "land", "regio", "dag"];
const METRIEK_VOLGORDE: Metriek[] = ["kosten", "conversies", "waarde", "klikken", "vertoningen", "cpa", "roas", "aov", "cvr", "ctr", "cpc", "cpm", "is", "is_budget", "is_rang", "benutting", "budget"];
const RELATIE_VOLGORDE: Relatie[] = ["waarde", "mom", "yoy", "vs_gemiddelde", "aandeel", "verschil", "doel"];

/** Het voorvoegsel van een id ("C" voor "C17"); null als het geen feit-id is. */
export function voorvoegselVan(id: string): string | null {
  return /^([A-Z]+)\d+$/.exec(id)?.[1] ?? null;
}

function vergelijk(a: Feit, b: Feit, focus: string): number {
  const ord = <T,>(lijst: readonly T[], x: T) => { const i = lijst.indexOf(x); return i < 0 ? lijst.length : i; };
  // De focusmaand vooraan, daarna nieuw naar oud: de lage nummers zijn de feiten die ertoe doen.
  const periode = a.periode === b.periode ? 0 : a.periode === focus ? -1 : b.periode === focus ? 1 : b.periode.localeCompare(a.periode);
  return ord(NIVEAU_VOLGORDE, a.niveau) - ord(NIVEAU_VOLGORDE, b.niveau)
    || a.naam.localeCompare(b.naam)
    || (a.campagne ?? "").localeCompare(b.campagne ?? "")
    || periode
    || ord(METRIEK_VOLGORDE, a.metriek) - ord(METRIEK_VOLGORDE, b.metriek)
    || ord(RELATIE_VOLGORDE, a.relatie) - ord(RELATIE_VOLGORDE, b.relatie)
    || (a.basis ?? "").localeCompare(b.basis ?? "")
    || a.waarde - b.waarde;
}

// ── Ranglijsten ─────────────────────────────────────────────────────────────

const LIJSTEN: Array<{ niveau: Niveau; metriek: Metriek; zonderConversies?: boolean; titel: string }> = [
  { niveau: "campagne", metriek: "kosten", titel: "campagnes op kosten" },
  { niveau: "campagne", metriek: "conversies", titel: "campagnes op conversies" },
  { niveau: "campagne", metriek: "waarde", titel: "campagnes op conversiewaarde" },
  { niveau: "campagne", metriek: "cpa", titel: "campagnes op CPA (hoogste eerst)" },
  { niveau: "campagne", metriek: "roas", titel: "campagnes op ROAS" },
  { niveau: "zoekterm", metriek: "kosten", titel: "zoektermen op kosten (over alle campagnes)" },
  { niveau: "zoekterm", metriek: "kosten", zonderConversies: true, titel: "zoektermen zonder conversies op kosten (over alle campagnes)" },
  { niveau: "advertentiegroep", metriek: "kosten", titel: "advertentiegroepen op kosten" },
];

function bouwLijsten(rijen: readonly SegmentRij[], focus: string): Ranglijst[] {
  const uit: Ranglijst[] = [];
  for (const def of LIJSTEN) {
    // Per naam opgeteld over campagnes (een zoekterm in drie campagnes is één term).
    const per = new Map<string, Totalen>();
    for (const r of rijen) {
      if (r.niveau !== def.niveau || r.periode !== focus) continue;
      const t = per.get(r.naam) ?? { kosten: 0, conversies: 0, waarde: 0, klikken: 0, vertoningen: 0 };
      t.kosten += r.kosten; t.conversies += r.conversies; t.waarde += r.waarde; t.klikken += r.klikken; t.vertoningen += r.vertoningen;
      per.set(r.naam, t);
    }
    const leden: RanglijstLid[] = [];
    for (const [naam, t] of per) {
      if (def.zonderConversies && t.conversies > 0) continue;
      const w = metriekenVanTotalen(t).find(([m]) => m === def.metriek)?.[2] ?? null;
      if (w === null || (def.metriek === "kosten" && w <= 0)) continue;
      leden.push({ naam, waarde: w });
    }
    if (leden.length < 2) continue;
    leden.sort((a, b) => b.waarde - a.waarde || a.naam.localeCompare(b.naam));
    uit.push({ id: `L${uit.length + 1}`, titel: def.titel, niveau: def.niveau, metriek: def.metriek, periode: focus, zonderConversies: !!def.zonderConversies, leden });
  }
  return uit;
}

// ── Het blad ────────────────────────────────────────────────────────────────

export const MAANDNAMEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];

/** "2026-11" wordt "november 2026": met jaartal, zodat de cijferpoort de maand niet verwart met die van vorig jaar. */
export function maandTekst(maand: string): string {
  if (!isMaand(maand)) return maand;
  return `${MAANDNAMEN[Number(maand.slice(5)) - 1]} ${maand.slice(0, 4)}`;
}

export function bouwFeitenblad(invoer: FeitenInvoer): FeitenBlad {
  const focus = invoer.focusMaand;
  const rijen = segmentRijenUit(invoer);
  const extra = extraAccountFeiten(rijen, focus, invoer.doelen);
  const register = bouwFeitenregister({
    focusMaand: focus,
    rijen,
    impressieAandeel: impressieAandeelUit(invoer.impressieAandeel ?? []),
    opgeslagen: [...extra.feiten, ...verspildeTermFeiten(invoer.verspildeTermen ?? [], focus)],
  });
  // Een bron zonder conversiewaarde geeft geen waardefeiten (anders was "ROAS 0" per zoekterm een feit).
  const zonderWaarde = (f: Feit) => ZONDER_WAARDE.has(f.niveau) && (f.metriek === "waarde" || f.metriek === "roas" || f.metriek === "aov");
  if (register.feiten.some(zonderWaarde)) {
    register.feiten = register.feiten.filter((f) => !zonderWaarde(f));
    for (const soort of Object.keys(register.index) as Array<keyof Feitenregister["index"]>) {
      const lijst = register.index[soort].feiten.filter((f) => !zonderWaarde(f));
      register.index[soort] = { abs: Float64Array.from(lijst.map((f) => Math.abs(f.waarde))), feiten: lijst };
    }
  }

  const gesorteerd = [...register.feiten].sort((a, b) => vergelijk(a, b, focus));
  const tellers = new Map<string, number>();
  const feiten: BladFeit[] = [];
  const perId = new Map<string, BladFeit>();
  const perSleutel = new Map<string, BladFeit>();
  for (const f of gesorteerd) {
    const vv = VOORVOEGSEL[f.niveau];
    const nr = (tellers.get(vv) ?? 0) + 1;
    tellers.set(vv, nr);
    // Het id op hetzelfde object als in het register: wat de cijferpoort vindt, heeft meteen zijn id.
    const bf = f as BladFeit;
    bf.id = `${vv}${nr}`;
    feiten.push(bf);
    perId.set(bf.id, bf);
    if (!perSleutel.has(feitSleutel(f))) perSleutel.set(feitSleutel(f), bf);
  }

  const spreiding: SpreidingOverzicht[] = [];
  for (const sp of extra.spreiding) {
    const [l, m, h, a] = sp.sleutels.map((k) => (k ? perSleutel.get(k)?.id ?? null : null));
    if (!l || !m || !h) continue;
    spreiding.push({ metriek: sp.metriek, plaats: sp.plaats, van: sp.van, laagsteId: l, mediaanId: m, hoogsteId: h, afstandId: a });
  }

  const vorige = maandPlus(focus, -1);
  const jaar = maandPlus(focus, -12);
  const venster12 = `${maandPlus(focus, -11)}..${focus}`;
  return {
    focusMaand: focus,
    vorigeMaand: vorige,
    jaarEerder: jaar,
    venster12,
    valuta: invoer.valuta,
    feiten,
    perId,
    register,
    lijsten: bouwLijsten(rijen, focus),
    periodes: [
      { id: "P1", tekst: maandTekst(focus) },
      { id: "P2", tekst: maandTekst(vorige) },
      { id: "P3", tekst: maandTekst(jaar) },
      { id: "P4", tekst: `de twaalf maanden ${maandTekst(maandPlus(focus, -11))} t/m ${maandTekst(focus)}` },
    ],
    spreiding,
  };
}

// ── Opzoeken ────────────────────────────────────────────────────────────────

export interface FeitVraag {
  niveau: Niveau;
  naam: string;
  campagne?: string | null;
  metriek: Metriek;
  relatie: Relatie;
  periode: string;
  basis?: string;
}

/** De feiten die precies bij een label passen. `campagne` undefined: elke; null: alleen zonder campagne. */
export function zoekFeiten(blad: FeitenBlad, vraag: FeitVraag): BladFeit[] {
  const naam = vraag.naam.toLowerCase();
  return blad.feiten.filter((f) =>
    f.niveau === vraag.niveau && f.naam.toLowerCase() === naam && f.metriek === vraag.metriek && f.relatie === vraag.relatie
    && f.periode === vraag.periode
    && (vraag.campagne === undefined || (vraag.campagne === null ? !f.campagne : f.campagne === vraag.campagne))
    && (vraag.basis === undefined || f.basis === vraag.basis));
}

/** De plaats van een naam in een ranglijst (1 = de hoogste), of null. */
export function plaatsIn(lijst: Ranglijst, naam: string): number | null {
  const i = lijst.leden.findIndex((l) => l.naam.toLowerCase() === naam.toLowerCase());
  return i < 0 ? null : i + 1;
}
