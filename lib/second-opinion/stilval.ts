/**
 * De STILVAL en het KANTELPUNT voor de Second Opinion (#51 en #50): wat een account dat niets meer levert per dag misloopt,
 * wat de wijzigingsgeschiedenis rond de laatste leverdag zegt over de oorzaak, en of het rendement al vóór de stilval (of
 * zonder stilval) in een blok van vijf dagen ineenzakte. Alles hier is puur; de lezers staan in evaluator.ts.
 *
 * WAAROM (jury 19 december 2026, ronde 6)
 *
 * Een account dat sinds een week niets leverde, midden in het hoogseizoen, stond bovenaan (#51), maar:
 *   - zonder bedrag: de klant las niet wat elke dag stilstand kost;
 *   - met een algemene checklist ("controleer de betaling, de accountstatus en of de campagnes gepauzeerd zijn"), terwijl de
 *     wijzigingsgeschiedenis rond de laatste leverdag GEEN pauze en geen budgetwijziging had: dan ligt de oorzaak vrijwel zeker
 *     op accountniveau (betaling of schorsing), en de gepauzeerde campagne kon van de lijst. Tijdens de stilval werd er wel aan
 *     het account gewerkt (uitsluitingen en assets via de API), maar het leverde niets;
 *   - #51 zei daarnaast "geen beperkingen op de 2 lopende campagnes", en las de biedstatus PAUSED niet;
 *   - #50 zei bij een ROAS die op 6 t/m 11 december halveerde (tegen 1 t/m 5 december en tegen dezelfde dagen vorig jaar):
 *     "de laatste dagen missen nog aankopen door de conversievertraging", terwijl de laatste leverdag ruim een week voor de sync lag.
 *
 * Wat de jury vroeg en hoe het hier staat (tegen de database van de drie accounts gelegd, 19 december 2026):
 *   - "gemiste waarde per dag: dezelfde maand vorig jaar x ROAS". De jury rekende de WAARDE per dag van die maand vorig jaar
 *     (kosten x ROAS / dagen); het account gaf vorig jaar in die maand ruim twee keer zoveel per dag uit als nu. Hier daarom de
 *     normale kosten per dag van NU maal de ROAS van dezelfde maand vorig jaar (de seizoensnorm), met de waarde per dag van
 *     vorig jaar ernaast als bovengrens: geen bedrag dat alleen klopt als het budget van vorig jaar terugkomt.
 *   - "een blok met ROAS meer dan 50% onder het vorige blok en onder dezelfde dagen vorig jaar". Op het account waar dit over
 *     ging, lag het blok net iets meer dan de helft onder het vorige blok, maar minder dan de helft onder vorig jaar: de tweede
 *     voorwaarde is dus "onder", niet "50% onder" (anders zag de regel het geval niet waarvoor hij gevraagd werd). De 50% tegen het vorige blok blijft.
 *   - "geen pauze of budgetwijziging" telt per soort resource: campagnes, budgetten, advertentiegroepen, biedstrategieën en het
 *     account zelf. Een uitsluiting of een asset stopt geen levering van het hele account.
 *
 * SCHAAL (AGENTS.md: 2000 accounts)
 *
 * Geen lezing hier. De evaluator leest per audit ads_account_daily met de waarde erbij (dezelfde ~86 rijen als al), dezelfde
 * maand vorig jaar (hoogstens 31 rijen), ads_campaign_monthly van de twaalf maanden vóór het venster (campagnes x 12 rijen,
 * gepagineerd op een unieke volgorde met een plafond van 20.000; afgekapt telt als niet gelezen, dan de oude zin in #50), en
 * ALLEEN bij een stilval de wijzigingsgeschiedenis van de laatste leverdag min twee dagen tot nu (begrensd op
 * STILVAL_WIJZIGING_MAX rijen; een volle lezing telt als niet gelezen). Bij 2000 accounts met elk een audit per nacht: 4.000
 * kleine lezingen extra (twee per audit) plus een paar voor de stilvallen, verspreid over de wachtrij van de analyses. De
 * eerste grens is de statement time-out van de campagnelezing bij een account met duizenden campagnes; die is begrensd door het
 * plafond. Het rekenwerk (blokken van vijf dagen, ketens, de ontleding per campagne) is lineair in de rijen van één account.
 */

import { formatRoas } from "../forecast-format";
import { type DagRij, type Levering, datumTekst } from "./recente-stand";

const getal = (v: unknown): number => {
  const x = Number(v ?? 0);
  return Number.isFinite(x) ? x : 0;
};

function plusDagen(datum: string, n: number): string {
  return new Date(Date.parse(`${datum.slice(0, 10)}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function dagenTussen(van: string, tot: string): number {
  return Math.round((Date.parse(`${tot.slice(0, 10)}T00:00:00Z`) - Date.parse(`${van.slice(0, 10)}T00:00:00Z`)) / 86_400_000);
}

/** "6 december" (zonder jaar). */
const dagMaand = (d: string) => datumTekst(d).replace(/ \d{4}$/, "");

/** "6 t/m 11 december", of "28 november t/m 3 december". */
export function dagBereik(van: string, tot: string): string {
  return van.slice(0, 7) === tot.slice(0, 7) ? `${Number(van.slice(8, 10))} t/m ${dagMaand(tot)}` : `${dagMaand(van)} t/m ${dagMaand(tot)}`;
}

// ── De conversievertraging ──────────────────────────────────────────────────

/** Ligt de laatste dag met levering meer dan zoveel dagen voor de laatste gesynchroniseerde dag, dan speelt de vertraging niet meer. */
export const VERTRAGING_DAGEN = 3;

/**
 * Speelt de conversievertraging nog mee in de lopende maand? Ja zolang de laatste dag met levering hoogstens VERTRAGING_DAGEN voor
 * de laatste gesynchroniseerde dag ligt (of als die dag niet bekend is: dan het oude voorbehoud). Puur.
 */
export function vertragingSpeeltMee(leverTot: string | null | undefined, tot: string | null | undefined): boolean {
  if (!leverTot || !tot) return true;
  return dagenTussen(leverTot, tot) <= VERTRAGING_DAGEN;
}

/** De zin die de vertragingszin vervangt als de laatste leverdag ver voor de sync ligt. */
export function geenVertragingZin(leverTot: string, tot: string): string {
  return `de laatste dag met levering (${dagMaand(leverTot)}) ligt ${dagenTussen(leverTot, tot)} dagen voor de laatste dag in de sync, dus de conversievertraging verklaart dit niet`;
}

// ── Het kantelpunt ──────────────────────────────────────────────────────────

/** De lopende maand in blokken van zoveel dagen vanaf de 1e; een rest korter dan een blok gaat bij het blok ervoor. */
export const KANTEL_BLOK_DAGEN = 5;
/** Een blok kantelt bij een ROAS die meer dan dit deel onder die van het blok ervoor ligt ... */
export const KANTEL_DALING = 0.5;
/** ... en onder dezelfde dagen vorig jaar, bij minstens zoveel normale dagen aan kosten in het blok (anders zegt de ROAS weinig). */
export const KANTEL_MIN_NORMDAGEN = 3;

export interface Kantelpunt {
  van: string;
  tot: string;
  kosten: number;
  waarde: number;
  roas: number;
  vorig: { van: string; tot: string; kosten: number; waarde: number; roas: number };
  vorigJaar: { kosten: number; waarde: number; roas: number };
}

/**
 * Het kantelpunt in de lopende maand (jury 19 december 2026): de dagen van de 1e tot en met `leverTot` (de laatste dag met
 * levering) in blokken van KANTEL_BLOK_DAGEN, het laatste blok dat (1) minstens KANTEL_MIN_NORMDAGEN normale dagen aan kosten
 * heeft, (2) een ROAS meer dan KANTEL_DALING onder het blok ervoor, (3) een ROAS onder dezelfde dagen vorig jaar, en (4) eindigt
 * meer dan VERTRAGING_DAGEN voor `tot` (anders kan het de conversievertraging zijn). null zonder zo'n blok, zonder waarde, of
 * zonder dagen van vorig jaar (zonder seizoensvergelijking geen kantelpunt: na een piek zakt de ROAS ook gewoon). Puur.
 */
export function kantelpunt(
  dagen: readonly DagRij[],
  dagenVorigJaar: readonly DagRij[] | null | undefined,
  o: { maand: string; leverTot: string | null | undefined; tot: string | null | undefined; normDag: number },
): Kantelpunt | null {
  if (!o.leverTot || !o.tot || !dagenVorigJaar || dagenVorigJaar.length === 0 || !(o.normDag > 0)) return null;
  const maand = o.maand.slice(0, 7);
  if (o.leverTot.slice(0, 7) !== maand) return null;
  const per = (rijen: readonly DagRij[]) => {
    const m = new Map<string, { kosten: number; waarde: number }>();
    for (const r of rijen) {
      const d = String(r.date).slice(0, 10);
      const x = m.get(d) ?? { kosten: 0, waarde: 0 };
      x.kosten += getal(r.cost);
      x.waarde += getal(r.conversions_value);
      m.set(d, x);
    }
    return m;
  };
  const nu = per(dagen), vj = per(dagenVorigJaar);
  const laatsteDag = Number(o.leverTot.slice(8, 10));
  // Blokken 1-5, 6-10, ...; een rest korter dan een blok gaat bij het blok ervoor.
  const grenzen: Array<[number, number]> = [];
  for (let s = 1; s <= laatsteDag; s += KANTEL_BLOK_DAGEN) grenzen.push([s, Math.min(s + KANTEL_BLOK_DAGEN - 1, laatsteDag)]);
  if (grenzen.length > 1 && grenzen[grenzen.length - 1][1] - grenzen[grenzen.length - 1][0] + 1 < KANTEL_BLOK_DAGEN) {
    const rest = grenzen.pop()!;
    grenzen[grenzen.length - 1][1] = rest[1];
  }
  const datum = (dag: number) => `${maand}-${String(dag).padStart(2, "0")}`;
  const vorigJaarDatum = (d: string) => `${Number(d.slice(0, 4)) - 1}${d.slice(4, 10)}`;
  const blokken = grenzen.map(([a, b]) => {
    let kosten = 0, waarde = 0, kostenVj = 0, waardeVj = 0;
    for (let d = a; d <= b; d++) {
      const x = nu.get(datum(d));
      if (x) { kosten += x.kosten; waarde += x.waarde; }
      const y = vj.get(vorigJaarDatum(datum(d)));
      if (y) { kostenVj += y.kosten; waardeVj += y.waarde; }
    }
    return { van: datum(a), tot: datum(b), kosten, waarde, kostenVj, waardeVj };
  });
  for (let i = blokken.length - 1; i >= 1; i--) {
    const b = blokken[i], v = blokken[i - 1];
    if (dagenTussen(b.tot, o.tot) <= VERTRAGING_DAGEN) continue;
    if (!(b.kosten >= o.normDag * KANTEL_MIN_NORMDAGEN) || !(v.kosten > 0) || !(v.waarde > 0) || !(b.kostenVj > 0) || !(b.waardeVj > 0)) continue;
    const roas = b.waarde / b.kosten, roasV = v.waarde / v.kosten, roasVj = b.waardeVj / b.kostenVj;
    if (roas < roasV * (1 - KANTEL_DALING) && roas < roasVj) {
      return {
        van: b.van, tot: b.tot, kosten: b.kosten, waarde: b.waarde, roas,
        vorig: { van: v.van, tot: v.tot, kosten: v.kosten, waarde: v.waarde, roas: roasV },
        vorigJaar: { kosten: b.kostenVj, waarde: b.waardeVj, roas: roasVj },
      };
    }
  }
  return null;
}

/** De zin over het kantelpunt voor #50 (in de recente stand). Puur. */
export function kantelZin(k: Kantelpunt, geld: (n: number) => string, o: { stilSinds?: string | null; tot: string }): string {
  const dagen = dagenTussen(k.tot, o.tot);
  return `Kantelpunt${o.stilSinds ? " vóór de stilval" : ""}: ${dagBereik(k.van, k.tot)} ROAS ${formatRoas(k.roas)} (${geld(k.kosten)} kosten, ${geld(k.waarde)} waarde), tegen ${formatRoas(k.vorig.roas)} op ${dagBereik(k.vorig.van, k.vorig.tot)} (${geld(k.vorig.kosten)} kosten) en ${formatRoas(k.vorigJaar.roas)} op dezelfde dagen vorig jaar: het rendement zakte met meer dan de helft${o.stilSinds ? ", al voordat de levering stopte" : ""}. Dat is niet de conversievertraging (het blok eindigt ${dagen} dagen voor de laatste dag in de sync). Test de checkout en de meting: een testaankoop, en of de aankooptag nog afgaat.`;
}

// ── Wat de stilval kost ──────────────────────────────────────────────────────

export interface Gemist {
  soort: "waarde" | "conversies";
  perDag: number;
  som: number;
  dagen: number;
  /** De ROAS of de CPA waarmee gerekend is, en waar die vandaan komt ("december 2025"). */
  maatstaf: number;
  bron: string;
  /** De waarde per dag in dezelfde maand vorig jaar (de bovengrens bij het budget van toen), of null. */
  vorigJaarPerDag: number | null;
}

/**
 * Wat de stilval per dag kost (jury 19 december 2026): de normale kosten per dag van NU (Levering.normDag, van vóór de stilval)
 * maal de ROAS van dezelfde maand vorig jaar (de seizoensnorm), of zonder waarde gedeeld door de CPA; en de som over de dagen
 * sinds de stilval tot en met de laatste gesynchroniseerde dag. null zonder stilval of zonder maatstaf. Puur.
 */
export function gemistBijStilval(
  l: Levering,
  o: { roas?: { waarde: number; bron: string } | null; cpa?: { waarde: number; bron: string } | null; vorigJaarWaardePerDag?: number | null },
): Gemist | null {
  if (!l.stil || !(l.normDag > 0)) return null;
  const dagen = l.stil.dagen;
  if (o.roas && o.roas.waarde > 0) {
    const perDag = l.normDag * o.roas.waarde;
    return { soort: "waarde", perDag, som: perDag * dagen, dagen, maatstaf: o.roas.waarde, bron: o.roas.bron, vorigJaarPerDag: o.vorigJaarWaardePerDag != null && o.vorigJaarWaardePerDag > 0 ? o.vorigJaarWaardePerDag : null };
  }
  if (o.cpa && o.cpa.waarde > 0) {
    const perDag = l.normDag / o.cpa.waarde;
    return { soort: "conversies", perDag, som: perDag * dagen, dagen, maatstaf: o.cpa.waarde, bron: o.cpa.bron, vorigJaarPerDag: null };
  }
  return null;
}

const eenDecimaal = (x: number) => x.toFixed(1).replace(".", ",");

/** De zin over wat de stilval kost, voor #51. Puur. */
export function gemistZin(g: Gemist, l: Levering, geld: (n: number) => string): string {
  const sinds = l.stil ? dagMaand(l.stil.sinds) : "de stilval";
  if (g.soort === "conversies") {
    return `Wat het kost: bij de normale ${geld(l.normDag)} kosten per dag en een CPA van ${geld(g.maatstaf)} (${g.bron}) lopen er ongeveer ${eenDecimaal(g.perDag)} conversies per dag mis, sinds ${sinds} samen ongeveer ${eenDecimaal(g.som)} (${g.dagen} dagen).`;
  }
  const vj = g.vorigJaarPerDag != null ? `; vorig jaar leverde ${g.bron} ${geld(g.vorigJaarPerDag)} waarde per dag, bij het budget van toen` : "";
  return `Wat het kost: bij de normale ${geld(l.normDag)} kosten per dag en de ROAS van ${g.bron} (${formatRoas(g.maatstaf)}) loopt er ongeveer ${geld(g.perDag)} waarde per dag mis, sinds ${sinds} samen ongeveer ${geld(g.som)} (${g.dagen} dagen)${vj}.`;
}

// ── De wijzigingsgeschiedenis rond de stilval ─────────────────────────────────

/** Zoveel dagen voor en na de laatste leverdag telt een wijziging als "rond de laatste leverdag". */
export const STILVAL_WIJZIGING_MARGE = 2;
/** Hoogstens zoveel rijen uit ads_change_history voor de stilval; een volle lezing telt als niet gelezen. */
export const STILVAL_WIJZIGING_MAX = 2000;

/** Resources waarvan een wijziging de levering kan stoppen (pauze, budget, status, biedstrategie, het account). */
const STOP_RESOURCES: ReadonlySet<string> = new Set(["CAMPAIGN", "CAMPAIGN_BUDGET", "AD_GROUP", "BIDDING_STRATEGY", "CUSTOMER", "ACCOUNT_BUDGET", "ACCOUNT_BUDGET_PROPOSAL"]);

const RESOURCE_TEKST: Record<string, string> = {
  CAMPAIGN: "campagnes",
  CAMPAIGN_BUDGET: "budgetten",
  AD_GROUP: "advertentiegroepen",
  BIDDING_STRATEGY: "biedstrategieën",
  CUSTOMER: "het account",
  ACCOUNT_BUDGET: "het accountbudget",
  ACCOUNT_BUDGET_PROPOSAL: "het accountbudget",
  CAMPAIGN_CRITERION: "campagnecriteria (zoals uitsluitingen of locaties)",
  AD_GROUP_CRITERION: "zoekwoorden of criteria in advertentiegroepen",
  ASSET: "assets",
  CAMPAIGN_ASSET: "campagne-assets",
  AD_GROUP_ASSET: "assets in advertentiegroepen",
  ASSET_GROUP: "assetgroepen",
  ASSET_GROUP_ASSET: "assets in assetgroepen",
  AD: "advertenties",
  AD_GROUP_AD: "advertenties",
  FEED: "feeds",
  FEED_ITEM: "feeditems",
};

const CLIENT_TEKST: Record<string, string> = {
  GOOGLE_ADS_API: "via de API",
  GOOGLE_ADS_WEB_CLIENT: "in de webinterface",
  GOOGLE_ADS_BULK_UPLOAD: "via een bulkupload",
  GOOGLE_ADS_EDITOR: "via Google Ads Editor",
  GOOGLE_ADS_SCRIPTS: "via een script",
  GOOGLE_ADS_AUTOMATED_RULE: "via een automatische regel",
  GOOGLE_ADS_RECOMMENDATIONS: "via een aanbeveling",
  GOOGLE_ADS_RECOMMENDATIONS_SUBSCRIPTION: "door Auto-Apply",
  INTERNAL_TOOL: "door Google",
  GOOGLE_ADS_MOBILE_APP: "in de app",
};

export interface Wijziging {
  change_datetime: string;
  resource_type: string | null;
  change_type?: string | null;
  campaign_name?: string | null;
  client_type?: string | null;
}

/**
 * Wat de wijzigingsgeschiedenis over een stilval zegt (jury 19 december 2026). `wijzigingen`: alle soorten, vanaf de laatste
 * leverdag min STILVAL_WIJZIGING_MARGE dagen; null als niet gelezen (dan null: de oude checklist blijft). Met de oorzaak die
 * de geschiedenis aanwijst en het advies dat daarbij hoort. Puur.
 */
export function stilvalDiagnose(l: Levering, wijzigingen: readonly Wijziging[] | null | undefined): { tekst: string; accountNiveau: boolean } | null {
  if (!l.stil || !l.stil.laatste || wijzigingen == null) return null;
  const laatste = l.stil.laatste.datum;
  const van = plusDagen(laatste, -STILVAL_WIJZIGING_MARGE), tot = plusDagen(laatste, STILVAL_WIJZIGING_MARGE);
  const dag = (w: Wijziging) => String(w.change_datetime ?? "").slice(0, 10);
  const soort = (w: Wijziging) => String(w.resource_type ?? "").toUpperCase();
  const rond = wijzigingen.filter((w) => dag(w) >= van && dag(w) <= tot && STOP_RESOURCES.has(soort(w)));
  const tijdens = wijzigingen.filter((w) => dag(w) >= l.stil!.sinds && !rond.includes(w));
  const delen: string[] = [];
  const accountNiveau = rond.length === 0;
  if (accountNiveau) {
    delen.push(`In de wijzigingsgeschiedenis staat rond de laatste dag met kosten (${dagBereik(van, tot)}) geen campagnewijziging: geen pauze en geen budget-, status- of biedstrategiewijziging. De oorzaak ligt dan waarschijnlijk op accountniveau: een betaling (facturering) of een schorsing (accountstatus).`);
  } else {
    const lijst = rond.slice(0, 4).map((w) => `${dagMaand(dag(w))}: ${RESOURCE_TEKST[soort(w)] ?? soort(w).toLowerCase().replace(/_/g, " ")}${w.campaign_name ? ` (${w.campaign_name})` : ""}${w.client_type && CLIENT_TEKST[String(w.client_type).toUpperCase()] ? ` ${CLIENT_TEKST[String(w.client_type).toUpperCase()]}` : ""}`);
    delen.push(`Rond de laatste dag met kosten (${dagBereik(van, tot)}) staan in de wijzigingsgeschiedenis ${rond.length} wijziging(en) aan campagnes, budgetten of het account: ${lijst.join("; ")}${rond.length > 4 ? ` (+${rond.length - 4} meer)` : ""}. Kijk eerst of die de levering stopten.`);
  }
  if (tijdens.length > 0) {
    // Per dag: aantallen per soort, en wie (de API, de webinterface, ...).
    const perDag = new Map<string, Wijziging[]>();
    for (const w of tijdens) perDag.set(dag(w), [...(perDag.get(dag(w)) ?? []), w]);
    const dagen = [...perDag.keys()].sort();
    const dagTekst = (d: string) => {
      const ws = perDag.get(d)!;
      const telling = new Map<string, number>();
      for (const w of ws) telling.set(soort(w), (telling.get(soort(w)) ?? 0) + 1);
      const wie = [...new Set(ws.map((w) => CLIENT_TEKST[String(w.client_type ?? "").toUpperCase()]).filter(Boolean))];
      return `op ${dagMaand(d)} ${[...telling.entries()].map(([s, n]) => `${n} aan ${RESOURCE_TEKST[s] ?? s.toLowerCase().replace(/_/g, " ")}`).join(" en ")}${wie.length > 0 ? ` (${wie.join(", ")})` : ""}`;
    };
    delen.push(`Tijdens de stilval ${tijdens.length === 1 ? "staat er één wijziging" : `staan er ${tijdens.length} wijzigingen`} in de geschiedenis, ${dagen.slice(0, 3).map(dagTekst).join("; ")}${dagen.length > 3 ? ` (+${dagen.length - 3} dagen meer)` : ""}: er wordt aan het account gewerkt, maar het levert niets.`);
  } else {
    delen.push("Tijdens de stilval staat er geen wijziging in de geschiedenis.");
  }
  delen.push(accountNiveau
    ? "Kijk vandaag de betaling (facturering) en de accountstatus na (de meldingen bovenaan het account): zolang niets levert, zegt geen ander punt iets over het budget of het doel."
    : "Kijk vandaag die wijzigingen, de betaling (facturering) en de accountstatus na: zolang niets levert, zegt geen ander punt iets over het budget of het doel.");
  return { tekst: delen.join(" "), accountNiveau };
}
