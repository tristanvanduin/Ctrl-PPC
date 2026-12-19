// De KANSENLAAG van de maandanalyse (ronde 3, onderzoek stap 3; jury maandrun 11 december 2026, "wat een senior had
// gezet" punt 4 en 7).
//
// De analyse noemde geen enkele kans: één rood lampje (de telling) zette elke campagne op "geen kans" (diagnose.ts,
// diagnoseBudget), en wat er aan kansen in de data zat, stond hoogstens als losse waarneming ("551 met een fout in de
// feed", die vrijwel allemaal niet in een campagne zaten). Een kans in dollars was op 32 verkopen in vier maanden
// schijnprecisie; de jury wilde een RANGORDE MET EEN VRAAG.
//
// Vier soorten, elk uit data die de route al leest:
//   1. rendement op verkopen per campagne: de verkopen en hun waarde tegen de kosten, over de zes maanden tot en met de
//      laatste maand met verkopen (of vanaf de eerste maand met verkopen, als de verkoopactie later begon: jury 17
//      december 2026, fout a), met het AANTAL verkopen erbij. Een verkoop is een conversie van een actie met de
//      categorie PURCHASE (of een andere verkoopcategorie, VERKOOP_CATEGORIEEN) en echte waarde; alleen als de categorie
//      onbekend is (geen catalogus, of DEFAULT) de oude grens van DREMPELS.orderMinWaardePerConversie per conversie
//      (review ronde 3, klein 1: bij 13 van de 20 klanten met acties lag elke aankoop onder 500, en was er geen kans);
//   2. verlies door budget: een campagne in de bovenste helft van die rangorde die in de focusmaand vertoningen op budget
//      verliest (minstens DREMPELS.budgetverliesSignaal);
//   3. merken zonder campagne: merken in de catalogus waarvan elk product "not_eligible_in_any_campaign" draagt;
//   4. Search zonder doelgroep: Search-campagnes met kosten in de focusmaand zonder doelgroeprij in de gesynchroniseerde
//      data. Die data is alleen ad_group_audience_view met vertoningen: een doelgroep op campagneniveau of zonder
//      vertoningen staat er niet in. Daarom een VRAAG ("klopt dat?"), geen vaststelling (review ronde 3, K1), en geen
//      kans als het account geen enkele doelgroeprij heeft (laadCampagnesMetDoelgroep geeft dan null).
//
// Regels:
//   - Geen omzetbedrag zolang een kans op minder dan DREMPELS.kansMinVerkopen verkopen rust: alleen de plaats in de
//     rangorde, het aantal verkopen en de verhouding (ROAS op verkopen) als indicatie.
//   - Bij een rode meting gaat de zekerheid omlaag ("laag"), maar de kans blijft staan, met "na de meetfix".
//   - Een kans op een campagne die in de laatste DREMPELS.kansWijzigingDagen dagen gewijzigd is, draait die wijziging
//     niet terug: hij wordt "aangehouden" met de datum van de wijziging en de eerste dag waarop hij weer kan.
//   - Elke kans eindigt op een vraag aan de klant; geen kans is een opdracht.
//   - Break-even (1 / marge) is een BAND van 30 tot 50% marge zolang de klant geen marge opgaf, en een oordeel dat omdraait
//     bij een maand meer of minder in het venster is geen hard oordeel over winst of verlies (jury 17 december 2026): sinds de
//     jury van 19 december heet een ROAS boven de hele band dan "boven break-even, maar wankel" (niet meer "rond": een hogere ROAS
//     heette "rond" en een lagere "boven").
//   - Jury 19 december 2026, punt 5: alleen campagnes die nog lopen (metadata, kosten in de focusmaand, en kosten in de
//     lopende maand zodra die GESTOPT_MIN_DAGEN loopt); een gestopte heet "al gestopt" met de laatste kostendag. Een
//     budgetkans vervalt op een campagne die de actiekeuze bevriest of waarvan ze de opschaling schrapte (budgetGeblokkeerd)
//     en in een account dat stilstaat. Een afspraak met de klant staat bij de campagne en is geen "geld dat terug kan"; bij
//     een rode meting staat die zin er helemaal niet. De kop telt hetzelfde als de tekst. Verschilt de ROAS tussen de laatste
//     BREUK_RECENT_MAANDEN maanden en de maanden ervoor meer dan BREUK_FACTOR keer EN valt het oordeel tegen break-even in
//     de twee delen anders uit (onder, tussen, boven), dan staan beide erbij.
//
// Schaal: alles hier is werk per campagne over rijen die de route al leest (maandtabel, conversieacties per maand), plus
// twee extra vensters voor de breuktoets (twee keer rendementOver, lineair in die rijen); geen lezing.
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__kansen_test.ts en __jury_1219_lopende_maand_kansen_test.ts.

import { maandPlus } from "@/lib/eval/cijfercontrole";
import { formatBedrag } from "@/lib/format/bedrag";
import { addDays } from "@/lib/reporting-date";
import { DREMPELS } from "./drempels";
import { accountStandUit, zonderKostenNietLopend } from "./accountstand";
import { BASIS_MARGE_AANNAME, BASIS_MARGE_KLANT, MARGE_BAND_BOVEN, VERKOOP_CATEGORIEEN } from "./diagnose-feiten";
import type { Diagnose } from "./diagnose-types";
import type { FeitenBlad } from "./feitenblad";
import type { Afspraak } from "@/lib/memory/klantfeiten";

type Rij = Record<string, unknown>;

export type KansSoort = "winstgevendheid" | "onder_break_even" | "rendement_verkopen" | "budgetverlies" | "merk_zonder_campagne" | "search_zonder_doelgroep";

export interface Kans {
  soort: KansSoort;
  /** De campagne of het merk. */
  object: string;
  /** De korte titel ("Budget volgen op verkopen"). */
  titel: string;
  /** Wat de data zegt, in gewone taal (bedragen alleen boven DREMPELS.kansMinVerkopen). */
  onderbouwing: string;
  /** De vraag aan de klant; elke kans heeft er een. */
  vraag: string;
  zekerheid: "middel" | "laag";
  /** Het aantal verkopen waarop de kans rust (null: geen verkoopkans, zoals een merk zonder campagne). */
  verkopen: number | null;
  /** Aangehouden omdat de campagne recent gewijzigd is: de reden en de eerste dag waarop de kans weer kan. */
  aangehouden?: { reden: string; vanaf: string };
}

export interface KansenInvoer {
  focusMaand: string;
  valuta: string | null;
  /** ads_campaign_monthly: kosten per campagne per maand. */
  campagnes: readonly Rij[];
  /** ads_conversion_action_monthly: conversies en waarde per actie per campagne per maand. */
  actieMaanden?: readonly Rij[] | null;
  /** ads_conversion_actions: de categorie per actie (PURCHASE, SUBMIT_LEAD_FORM, ...). Null: onbekend, dan de grens per conversie. */
  acties?: readonly Rij[] | null;
  /** Campagnes (kleine letters) die al een budgetactie in de actietabel hebben: dan geen budgetkans ernaast (klein 3). */
  budgetActieCampagnes?: ReadonlySet<string>;
  /** ads_campaign_impression_share (na zonderHistorischBudget): search_budget_lost_is per campagne per maand. */
  impressieAandeel?: readonly Rij[];
  /** ads_campaign_metadata: het campagnetype. */
  campagneMeta?: readonly Rij[];
  /** ads_shopping_products (pakket 1): merk en issues per product. Null: niet gemeten. */
  catalogus?: readonly Rij[] | null;
  /** De campagnes met minstens één doelgroep in het venster (laadCampagnesMetDoelgroep). Null: niet gemeten. */
  campagnesMetDoelgroep?: ReadonlySet<string> | null;
  /** Is de meting rood (A-01)? Dan zekerheid laag en "na de meetfix". */
  metingRood: boolean;
  /**
   * Per campagne (kleine letters) de laatste datum van een wijziging (W-feit) in het account, en wat: vanaf de eerste dag
   * van de focusmaand. Binnen DREMPELS.kansWijzigingDagen houdt hij een budgetkans aan; een oudere wijziging in of na de
   * focusmaand staat in de onderbouwing (klein 2: een verlaging op 10 november bleef anders onzichtbaar).
   */
  wijzigingen?: ReadonlyMap<string, { datum: string; soorten: string[] }>;
  /** Vandaag ("JJJJ-MM-DD"; in een terugtest de peildatum). */
  vandaag: string;
  /**
   * De brutomarge (fractie, 0.3 = 30%) en of de klant hem opgaf (anders een aanname, D19): break-even op ROAS is 1 / marge
   * (jury maandrun 12 december 2026, verbeterpunt 5). Weggelaten of null: geen oordeel over winstgevendheid.
   */
  marge?: { fractie: number; opgegeven: boolean } | null;
  /**
   * Eén oordeel per campagne (jury 12 december, verbeterpunt 6): campagnen (kleine letters) die een diagnose een
   * verliespost noemt of "geen kans om op te schalen", met de reden. Zo'n campagne krijgt geen budgetkans.
   */
  geenSchaalkans?: ReadonlyMap<string, string>;
  /**
   * Jury maandrun 19 december 2026, punt 5: de campagnen (kleine letters) waarop de actiekeuze een budgetkans uitsluit, met
   * de reden (budgetKansBlokkades in format.ts): een actie die de campagne twee weken bevriest, of een opschaling die de
   * keuze schrapte. Zo'n campagne krijgt geen budgetkans.
   */
  budgetGeblokkeerd?: ReadonlyMap<string, string>;
  /** De afspraken met de klant (klantfeiten): een campagne die niet afgeschaald mag worden, is geen "geld dat terug kan". */
  afspraken?: readonly Afspraak[] | null;
  /**
   * De dagcijfers na de focusmaand (ads_campaign_daily): per campagne (kleine letters) de laatste dag met kosten (ook in de
   * focusmaand), welke campagnes na de focusmaand kosten hadden, en over hoeveel dagen. Weggelaten: alleen de metadata en
   * de maandcijfers beslissen of een campagne nog loopt.
   */
  dagKosten?: { laatste: ReadonlyMap<string, string>; naFocus: ReadonlySet<string>; dagenNaFocus: number } | null;
  /** Staat het account stil (lopende-maand.ts, de stilstand)? Dan geen budgetkans: eerst de stilstand. */
  stilstandSinds?: string | null;
}

const n = (v: unknown): number => {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
};
const s = (v: unknown): string => (v === null || v === undefined ? "" : String(v)).trim();
const maandVan = (v: unknown): string => s(v).slice(0, 7);
const nl = (x: number, d = 0): string => x.toLocaleString("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Hoeveel kansen er hoogstens in het document komen (de winstgevendheid van het account bovenaan telt mee: 1 + 6). */
export const MAX_KANSEN = 7;
/** Zoveel verkopen heeft een campagne minstens om in de rangorde te staan. */
export const MIN_VERKOPEN_RANGORDE = 2;
/**
 * Een campagne zonder één gemeten verkoop staat in het blok "onder break-even" vanaf dit aandeel (procent) van de kosten over
 * het venster (jury maandrun 18 december 2026, punt 4). Herkomst: dezelfde 1% als structuurMinAandeelKosten: daaronder (een
 * catch-campagne van een paar dollar) is het geen geld dat ergens anders heen kan.
 */
export const ONDER_ZONDER_VERKOOP_MIN_AANDEEL = 1;
/** Zoveel maanden telt het venster van het rendement op verkopen (tot en met de laatste maand met verkopen). */
export const KANS_VENSTER_MAANDEN = 6;
/**
 * Een campagne zonder één euro na de focusmaand, terwijl het account wel uitgaf, is gestopt vanaf zoveel dagen in de lopende
 * maand (jury 19 december 2026, punt 5). Herkomst: een week; korter kan een campagne met een klein budget een paar dagen
 * niets uitgeven zonder gestopt te zijn.
 */
export const GESTOPT_MIN_DAGEN = 7;
/**
 * Breuktoets per venster (jury 19 december 2026, punt 5): het venster gesplitst in de laatste BREUK_RECENT_MAANDEN maanden
 * en de maanden ervoor; verschilt de ROAS op verkopen tussen die twee meer dan BREUK_FACTOR keer en verschilt het oordeel
 * tegen break-even (onder, tussen, boven), dan staan beide erbij
 * (geen oordeel op het recente deel: op een paar verkopen per deel). Alleen bij een venster van minstens BREUK_MIN_MAANDEN.
 */
export const BREUK_FACTOR = 1.5;
export const BREUK_RECENT_MAANDEN = 2;
export const BREUK_MIN_MAANDEN = 4;

export interface VerkoopRendement { campagne: string; kosten: number; verkopen: number; waarde: number; roas: number | null }

/** De categorieën van Google (conversion_action.category) die een verkoop zijn: één lijst, in diagnose-feiten.ts. */
export { VERKOOP_CATEGORIEEN };

/**
 * Of een maandrij van een actie verkopen telt. Met een bekende categorie (niet leeg, niet DEFAULT) beslist die: een
 * verkoopcategorie met meer dan één eenheid waarde per conversie (geen plaatshouder), anders nooit. Zonder categorie de
 * grens van DREMPELS.orderMinWaardePerConversie per conversie.
 */
export function verkoopTeller(acties: readonly Rij[] | null | undefined): (r: Rij) => boolean {
  const cat = new Map<string, string>();
  for (const a of acties ?? []) {
    const c = s(a.category).toUpperCase();
    if (!c || c === "DEFAULT" || c === "UNSPECIFIED" || c === "UNKNOWN") continue;
    if (s(a.conversion_action_id)) cat.set(`id:${s(a.conversion_action_id)}`, c);
    if (s(a.name)) cat.set(`naam:${s(a.name)}`, c);
  }
  return (r: Rij) => {
    const c = n(r.conversions);
    if (c <= 0) return false;
    const perConversie = n(r.conversions_value) / c;
    const categorie = cat.get(`id:${s(r.conversion_action_id)}`) ?? cat.get(`naam:${s(r.conversion_action_name)}`);
    if (categorie) return VERKOOP_CATEGORIEEN.has(categorie) && perConversie > 1;
    return perConversie > DREMPELS.orderMinWaardePerConversie;
  };
}

/**
 * De bovenkant van de margeband als de klant geen marge opgaf (jury maandrun 17 december 2026, verbeterpunt 1: break-even
 * als bandbreedte bij een onbekende marge, niet als vonnis). De onderkant is DREMPELS.margeAanname (30%); herkomst van de
 * band: specialist 8b en drempels.ts (margeAanname: "de onderkant van 30-50% in retail"), de 40% ertussen als midden.
 */
export { MARGE_BAND_BOVEN };
export const MARGE_BAND_MIDDEN = 0.4;

/** De sleutel van een verkoopactie: de naam, anders het id. */
const actieSleutel = (r: Rij): string => s(r.conversion_action_name) || s(r.conversion_action_id);

/**
 * De eerste maand met verkopen (over alle geladen maanden t/m de focusmaand, ook vóór het venster), van één actie of van
 * alle verkoopacties samen. Een actie "bestaat" vanaf haar eerste verkoop: een maand zonder rijen van die actie vóór die
 * maand is geen maand zonder verkopen, maar een maand zonder verkoopmeting.
 */
function eersteVerkoopmaand(invoer: Pick<KansenInvoer, "focusMaand" | "actieMaanden" | "acties">, actie: string | null = null): string | null {
  const isVerkoop = verkoopTeller(invoer.acties);
  let eerste: string | null = null;
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month);
    if (!/^\d{4}-\d{2}$/.test(m) || m > invoer.focusMaand || !isVerkoop(r)) continue;
    if (actie !== null && actieSleutel(r) !== actie) continue;
    if (eerste === null || m < eerste) eerste = m;
  }
  return eerste;
}

/**
 * De verkoopactie die over [van, tot] meer dan de helft van de verkoopwaarde draagt, met dat aandeel (0..100); null als
 * geen enkele actie dat doet. Review 17 december 2026 (op de echte rijen van de jury): de eerste verkoopmaand over ALLE
 * verkoopacties samen viel vóór het blok, omdat een kleine tweede verkoopactie al eerder een paar verkopen had; zo bleef
 * een maand zonder de verkoopactie die de meting draagt in het venster.
 */
export function verkoopDrager(invoer: Pick<KansenInvoer, "actieMaanden" | "acties">, van: string, tot: string): { actie: string; aandeel: number } | null {
  const isVerkoop = verkoopTeller(invoer.acties);
  const per = new Map<string, number>();
  let totaal = 0;
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month), a = actieSleutel(r);
    if (!a || m < van || m > tot || !isVerkoop(r)) continue;
    const w = n(r.conversions_value);
    per.set(a, (per.get(a) ?? 0) + w);
    totaal += w;
  }
  if (!(totaal > 0)) return null;
  const [actie, w] = [...per.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
  return w / totaal > 0.5 ? { actie, aandeel: (w / totaal) * 100 } : null;
}

/** Per campagne de kosten, verkopen en verkoopwaarde over [van, tot]; alleen campagnes met kosten, op ROAS gesorteerd. */
function rendementOver(invoer: Pick<KansenInvoer, "campagnes" | "actieMaanden" | "acties">, van: string, tot: string): { rijen: VerkoopRendement[]; totaalVerkopen: number } {
  const isVerkoop = verkoopTeller(invoer.acties);
  const per = new Map<string, VerkoopRendement>();
  const rij = (c: string) => per.get(c) ?? { campagne: c, kosten: 0, verkopen: 0, waarde: 0, roas: null };
  for (const r of invoer.campagnes) {
    const m = maandVan(r.month), c = s(r.campaign_name);
    if (!c || m < van || m > tot) continue;
    const x = rij(c); x.kosten += n(r.cost); per.set(c, x);
  }
  let totaal = 0;
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month), c = s(r.campaign_name);
    if (!c || m < van || m > tot || !isVerkoop(r)) continue;
    const x = rij(c); x.verkopen += n(r.conversions); x.waarde += n(r.conversions_value); per.set(c, x);
    totaal += n(r.conversions);
  }
  const rijen = [...per.values()].map((x) => ({ ...x, roas: x.kosten > 0 ? x.waarde / x.kosten : null }))
    .filter((x) => x.kosten > 0)
    .sort((a, b) => (b.roas ?? -1) - (a.roas ?? -1) || b.verkopen - a.verkopen || a.campagne.localeCompare(b.campagne));
  return { rijen, totaalVerkopen: totaal };
}

/**
 * Per campagne de verkopen (conversies van acties met meer dan DREMPELS.orderMinWaardePerConversie waarde per conversie in
 * die maand en campagne), hun waarde en de kosten, over het venster. Het venster eindigt op de laatste maand t/m de
 * focusmaand met verkopen in het account: bij een import die in de focusmaand ontbreekt, telt die maand niet als
 * "kosten zonder verkopen" (anders zakt elke campagne met dezelfde fout).
 *
 * Het venster BEGINT bij de eerste maand met verkopen, als die binnen de KANS_VENSTER_MAANDEN valt (jury maandrun 17
 * december 2026, fout a): een verkoopactie die pas in juli begint, maakte juni tot een maand met kosten en zonder verkopen,
 * en het label "de maanden met gemeten verkopen" was onwaar. Welke actie: de verkoopactie die in het blok meer dan de
 * helft van de verkoopwaarde draagt (verkoopDrager; review 17 december 2026: een kleine tweede verkoopactie met een paar
 * eerdere verkopen hield anders het hele blok vast). Had die actie al vóór het blok verkopen, dan "bestaat" ze al en blijft
 * het vaste blok (een maand zonder verkopen is dan echt een maand zonder verkopen).
 */
export function rendementOpVerkopen(invoer: Pick<KansenInvoer, "focusMaand" | "campagnes" | "actieMaanden" | "acties">): { venster: { van: string; tot: string } | null; rijen: VerkoopRendement[]; totaalVerkopen: number; ingekort: boolean; drager: { actie: string; aandeel: number } | null } {
  const verkoopMaanden = new Set<string>();
  const isVerkoop = verkoopTeller(invoer.acties);
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month);
    if (m <= invoer.focusMaand && isVerkoop(r)) verkoopMaanden.add(m);
  }
  const tot = [...verkoopMaanden].sort().at(-1);
  if (!tot) return { venster: null, rijen: [], totaalVerkopen: 0, ingekort: false, drager: null };
  const blok = maandPlus(tot, -(KANS_VENSTER_MAANDEN - 1));
  // De verkoopactie die in het blok de meting draagt, bepaalt waar de meting begint (review 17 december 2026); zonder
  // zo'n actie de eerste verkoop van alle verkoopacties samen.
  const drager = verkoopDrager(invoer, blok, tot);
  const eerste = eersteVerkoopmaand(invoer, drager?.actie ?? null);
  const van = eerste && eerste > blok ? eerste : blok;
  const { rijen, totaalVerkopen } = rendementOver(invoer, van, tot);
  return { venster: { van, tot }, rijen, totaalVerkopen, ingekort: van !== blok, drager: van !== blok ? drager : null };
}

/**
 * Vanaf dit aandeel (procent) van de conversiewaarde uit verkopen is de waarde bruikbaar als ROAS op verkopen, ook als de
 * kolom Conversies leads en verkopen mengt (jury maandrun 17 december 2026, fout e: de waarde kwam sinds de start van een verkoopimport
 * vrijwel helemaal uit geïmporteerde verkopen, en de analyse noemde de waardemeting "onbruikbaar"). Herkomst: eigen afleiding: vier vijfde laat
 * hoogstens een vijfde leadwaarde over, minder dan de spreiding tussen twee maanden met een paar verkopen.
 */
export const WAARDE_UIT_VERKOPEN_MIN = 80;

export interface WaardeVerdeling {
  /** De eerste maand van het venster (de eerste maand met verkopen binnen KANS_VENSTER_MAANDEN, zoals rendementOpVerkopen). */
  sinds: string;
  tot: string;
  /** Het aandeel van de conversiewaarde uit verkopen (0..100). */
  aandeelVerkoop: number;
  /** De acties met verkopen, op waarde. */
  verkoopActies: string[];
  /** De acties met conversies maar zonder verkoop (leads), op conversies. */
  leadActies: string[];
}

/**
 * Waar de conversiewaarde vandaan komt over het verkoopvenster (rendementOpVerkopen): uit verkopen (verkoopTeller) of uit
 * leads. Null zonder verkopen of zonder waarde. Puur.
 */
export function waardeUitVerkopen(invoer: Pick<KansenInvoer, "focusMaand" | "actieMaanden" | "acties">): WaardeVerdeling | null {
  const venster = rendementOpVerkopen({ ...invoer, campagnes: [] }).venster;
  if (!venster) return null;
  const isVerkoop = verkoopTeller(invoer.acties);
  const verkoop = new Map<string, number>(), lead = new Map<string, number>();
  let totaal = 0, uitVerkoop = 0;
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month), naam = s(r.conversion_action_name);
    if (!naam || m < venster.van || m > invoer.focusMaand) continue;
    const w = n(r.conversions_value);
    totaal += w;
    if (isVerkoop(r)) { uitVerkoop += w; verkoop.set(naam, (verkoop.get(naam) ?? 0) + w); }
    else if (n(r.conversions) > 0) lead.set(naam, (lead.get(naam) ?? 0) + n(r.conversions));
  }
  if (!(totaal > 0)) return null;
  const op = (m: Map<string, number>) => [...m.entries()].filter(([naam]) => !verkoop.has(naam) || m === verkoop).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([naam]) => naam);
  return { sinds: venster.van, tot: invoer.focusMaand, aandeelVerkoop: (uitVerkoop / totaal) * 100, verkoopActies: op(verkoop), leadActies: op(lead) };
}

/**
 * De vensters voor de gevoeligheidstoets van het break-even-oordeel (jury 17 december, verbeterpunt 1): een maand eerder
 * beginnen, een maand later beginnen en een maand eerder eindigen. Alleen vensters van minstens twee maanden.
 */
export function gevoeligheidsVensters(venster: { van: string; tot: string }): Array<{ van: string; tot: string }> {
  const uit: Array<{ van: string; tot: string }> = [{ van: maandPlus(venster.van, -1), tot: venster.tot }];
  if (maandPlus(venster.van, 1) < venster.tot) uit.push({ van: maandPlus(venster.van, 1), tot: venster.tot });
  if (venster.van < maandPlus(venster.tot, -1)) uit.push({ van: venster.van, tot: maandPlus(venster.tot, -1) });
  return uit;
}

/** Het oordeel tegen break-even: boven of onder bij elke marge in de band, of ertussen (hangt aan de marge). */
export type BreakEvenOordeel = "boven" | "onder" | "tussen";

/** De marges om tegen te toetsen: de opgegeven marge, of de band van DREMPELS.margeAanname tot MARGE_BAND_BOVEN. */
export function margeBand(marge: { fractie: number; opgegeven: boolean }): number[] {
  if (marge.opgegeven) return [marge.fractie];
  return [...new Set([Math.min(marge.fractie, DREMPELS.margeAanname), MARGE_BAND_MIDDEN, MARGE_BAND_BOVEN])].filter((x) => x > 0).sort((a, b) => a - b);
}

export function breakEvenOordeel(roas: number, band: readonly number[]): BreakEvenOordeel {
  const hoogsteDrempel = 1 / band[0];
  const laagsteDrempel = 1 / band[band.length - 1];
  if (roas >= hoogsteDrempel) return "boven";
  if (roas < laagsteDrempel) return "onder";
  return "tussen";
}

/** Een maand als "juni 2026". */
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const maandTekst = (m: string) => `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

/**
 * Of een campagne nog loopt: met metadata moet ze erin staan als aan (ads_campaign_metadata bevat alleen ingeschakelde
 * campagnes; markeerVerouderdeMeta zet een verouderde rij op niet ingeschakeld), en met maandcijfers van de focusmaand moet
 * ze kosten hebben, behalve als ze in de laatste sync aan staat en in de periode niet uit stond (een nieuwe of net
 * heractiveerde campagne; review r11, punt 3, zonderKostenNietLopend). Zonder metadata of zonder cijfers van de focusmaand:
 * geen oordeel (loopt). Zuiver.
 */
export function lopendeCampagnes(invoer: Pick<KansenInvoer, "campagnes" | "campagneMeta" | "focusMaand">): (naam: string) => boolean {
  // Eén regel met de actiepoort (accountstand.ts): niet actief alleen met bewijs (metadata bekend en de campagne staat er
  // niet in, of staat op NIET_INGESCHAKELD); een rij zonder status is geen bewijs. Geen kosten alleen met maandcijfers van
  // de focusmaand.
  const stand = accountStandUit({ focusMaand: invoer.focusMaand, meta: invoer.campagneMeta, campagneMaanden: invoer.campagnes });
  const per = new Map(stand.campagnes.map((c) => [c.naam.trim().toLowerCase(), c] as const));
  return (naam: string) => {
    const c = per.get(naam.trim().toLowerCase());
    if (!c) return true;
    // Review r11, punt 3: zelfde regel als de actiepoort (zonderKostenNietLopend).
    return c.actief !== false && !zonderKostenNietLopend(c);
  };
}

/** De kansen, in rangorde (rendement en budget eerst, dan assortiment en doelgroepen), hoogstens MAX_KANSEN. */
export function bouwKansen(invoer: KansenInvoer): Kans[] {
  const uit: Kans[] = [];
  const zekerheid: Kans["zekerheid"] = invoer.metingRood ? "laag" : "middel";
  const naMeetfix = invoer.metingRood ? " Pas na de meetfix: zolang de meting rood is, is dit een richting, geen bewijs." : "";
  const r = rendementOpVerkopen(invoer);
  const venster = r.venster ? `${maandTekst(r.venster.van)} t/m ${maandTekst(r.venster.tot)}` : "";
  // Een campagne met één verkoop staat niet in de rangorde: één order maakt haar ROAS (de jury: "per campagne 0 tot 10").
  const metVerkopen = r.rijen.filter((x) => x.verkopen >= MIN_VERKOPEN_RANGORDE);
  const bedrag = (x: VerkoopRendement) => x.verkopen >= DREMPELS.kansMinVerkopen
    ? ` (verkoopwaarde ${formatBedrag(x.waarde, invoer.valuta, { decimalen: 0 })} op ${formatBedrag(x.kosten, invoer.valuta, { decimalen: 0 })} kosten)` : "";
  const verkopenTekst = (v: number) => `${nl(v, v % 1 === 0 ? 0 : 1)} ${Math.abs(v - 1) < 1e-9 ? "verkoop" : "verkopen"}`;

  // 0. Winstgevendheid op gemeten verkopen (jury 12 december, verbeterpunt 5): het hele account over het venster met
  //    verkopen, de kosten per verkoop, en break-even op ROAS uit de marge (1 / marge). Elke kans hieronder staat ertegen.
  // Break-even als bandbreedte bij een onbekende marge, en getoetst op gevoeligheid (jury 17 december, verbeterpunt 1): een
  // oordeel dat omdraait bij een maand meer of minder in het venster, is geen oordeel.
  const band = invoer.marge && invoer.marge.fractie > 0 ? margeBand(invoer.marge) : null;
  const varianten = r.venster ? gevoeligheidsVensters(r.venster)
    // Een maand eerder beginnen dan de eerste verkoopmaand voegt een maand zonder verkoopmeting toe: dat is geen toets.
    .filter((x) => !(r.ingekort && x.van < r.venster!.van))
    .map((x) => rendementOver(invoer, x.van, x.tot)) : [];
  const roasIn = (rr: { rijen: VerkoopRendement[] }, campagne: string | null): number | null => {
    if (campagne !== null) return rr.rijen.find((x) => x.campagne === campagne)?.roas ?? null;
    const k = rr.rijen.reduce((a, x) => a + x.kosten, 0), w = rr.rijen.reduce((a, x) => a + x.waarde, 0);
    return k > 0 ? w / k : null;
  };
  const pctM = (f: number) => nl(f * 100);
  const tegenBreakEven = (roas: number | null, campagne: string | null) => {
    if (!band || roas === null) return "";
    const oordeel = breakEvenOordeel(roas, band);
    // Alleen een omslag tussen "boven" en "onder" is omdraaien (review 17 december 2026): een variant die in de band valt,
    // maakt van een oordeel dat bij elke marge geldt geen "geen oordeel".
    const tegenover = oordeel === "boven" ? "onder" : oordeel === "onder" ? "boven" : null;
    const draait = tegenover !== null && varianten.some((v) => { const x = roasIn(v, campagne); return x !== null && breakEvenOordeel(x, band) === tegenover; });
    // Jury maandrun 18 december 2026, punt 4: de band oplopend (de laagste ROAS eerst), niet "3,33 tot 2,00".
    const drempels = band.length === 1 ? `ROAS ${nl(1 / band[0], 2)} bij ${pctM(band[0])}% marge`
      // Review van 19 december 2026 (nit): de marge bij elk eind, zodat niets aflopend leest.
      : `ROAS ${nl(1 / band[band.length - 1], 2)} (bij ${pctM(band[band.length - 1])}% marge) tot ${nl(1 / band[0], 2)} (bij ${pctM(band[0])}% marge)`;
    // Jury maandrun 19 december 2026, punt 5: een hogere ROAS heette "rond break-even" en een lagere "boven". Een ROAS boven (of onder) de hele
    // band blijft boven (onder), maar "wankel": een maand meer of minder in het venster draait het oordeel om.
    if (draait) return `, ${oordeel} break-even, maar wankel (${drempels}): bij een maand meer of minder in het venster ligt de ROAS ${tegenover} break-even, dus geen hard oordeel over winst of verlies`;
    if (oordeel === "boven") return `, boven break-even (${drempels})`;
    if (oordeel === "onder") return band.length === 1 ? `, ONDER break-even (${drempels}): op deze marge verlies` : `, ONDER break-even bij elke marge in de band (${drempels}): verlies, tenzij de marge hoger is dan ${pctM(band[band.length - 1])}%`;
    return `, binnen de band (${drempels}): break-even bij een marge van ${pctM(1 / roas)}%, het oordeel hangt aan de echte marge`;
  };
  // Jury maandrun 19 december 2026, punt 5: alleen campagnes die nog lopen zijn een kans. Gestopt is: niet aan in de laatste
  // sync of zonder kosten in de focusmaand (lopendeCampagnes, dezelfde regel als de actiepoort), of zonder één euro in de
  // lopende maand terwijl die al minstens GESTOPT_MIN_DAGEN dagen loopt en het account wel uitgaf.
  const lopendMeta = lopendeCampagnes(invoer);
  const dk = invoer.dagKosten ?? null;
  const sleutel = (c: string) => c.trim().toLowerCase();
  const loopt = (c: string) => lopendMeta(c) && !(dk && dk.dagenNaFocus >= GESTOPT_MIN_DAGEN && dk.naFocus.size > 0 && !dk.naFocus.has(sleutel(c)));
  const laatsteKosten = (c: string): string => {
    const d = dk?.laatste.get(sleutel(c));
    if (d && /^\d{4}-\d{2}-\d{2}$/.test(d)) return `laatste kosten op ${Number(d.slice(8, 10))} ${maandTekst(d.slice(0, 7))}`;
    const m = invoer.campagnes.filter((x) => s(x.campaign_name) === c && n(x.cost) > 0).map((x) => maandVan(x.month)).filter((x) => /^\d{4}-\d{2}$/.test(x)).sort().at(-1);
    return m ? `laatste kosten in ${maandTekst(m)}` : "geen kosten meer";
  };
  // Een afspraak met de klant die afschalen of pauzeren verbiedt: zo'n campagne is geen "geld dat terug kan".
  const BESCHERMD = new Set(["pauzeren", "afschalen", "verwijderen"]);
  const afspraakVan = (c: string) => (invoer.afspraken ?? []).find((a) => a.soort === "verboden" && !!a.campagne && sleutel(a.campagne) === sleutel(c) && a.ingrepen.some((i) => BESCHERMD.has(i)));
  const afspraakTekst = (a: Afspraak) => `afspraak met de klant: niet ${a.ingrepen.filter((i) => BESCHERMD.has(i)).join(" of ")}${a.voorwaarde ? ` tot ${a.voorwaarde}` : ""}`;
  // De breuktoets per venster: de laatste BREUK_RECENT_MAANDEN maanden tegen de maanden ervoor.
  const maanden = (van: string, tot: string) => (Number(tot.slice(0, 4)) - Number(van.slice(0, 4))) * 12 + Number(tot.slice(5, 7)) - Number(van.slice(5, 7)) + 1;
  const periode = (van: string, tot: string) => (van === tot ? maandTekst(van) : van.slice(0, 4) === tot.slice(0, 4) ? `${MAANDEN[Number(van.slice(5, 7)) - 1]} t/m ${maandTekst(tot)}` : `${maandTekst(van)} t/m ${maandTekst(tot)}`);
  const breukDelen = r.venster && maanden(r.venster.van, r.venster.tot) >= BREUK_MIN_MAANDEN
    ? [{ van: r.venster.van, tot: maandPlus(r.venster.tot, -BREUK_RECENT_MAANDEN) }, { van: maandPlus(r.venster.tot, -(BREUK_RECENT_MAANDEN - 1)), tot: r.venster.tot }] : null;
  const breukRijen = breukDelen ? breukDelen.map((d) => rendementOver(invoer, d.van, d.tot)) : null;
  const breuk = (c: string): string | null => {
    if (!breukDelen || !breukRijen) return null;
    const [a, b] = breukRijen.map((rr) => rr.rijen.find((x) => x.campagne === c));
    if (!a || !b || !(a.kosten > 0) || !(b.kosten > 0)) return null;
    const ra = a.waarde / a.kosten, rb = b.waarde / b.kosten;
    const [lo, hi] = [Math.min(ra, rb), Math.max(ra, rb)];
    if (!(hi > 0) || (lo > 0 && hi / lo <= BREUK_FACTOR)) return null;
    // Alleen een omslag als het oordeel tegen break-even tussen de delen verschilt (naspeling 19 december 2026: een
    // merkcampagne op 29 en 51 kreeg anders "een omslag"; zonder deze regel stond het bij bijna elke campagne).
    if (!band || breakEvenOordeel(ra, band) === breakEvenOordeel(rb, band)) return null;
    return `${periode(breukDelen[0].van, breukDelen[0].tot)}: ROAS ${nl(ra, 2)}, ${periode(breukDelen[1].van, breukDelen[1].tot)}: ROAS ${nl(rb, 2)}, een omslag in het venster: lees beide`;
  };
  const vensterLabel = r.ingekort
    ? `vanaf de eerste maand met gemeten verkopen${r.drager ? ` van "${r.drager.actie}", dat ${nl(r.drager.aandeel, 0)}% van de verkoopwaarde draagt` : ""}`
    : `de ${KANS_VENSTER_MAANDEN} maanden t/m de laatste maand met gemeten verkopen`;
  if (r.venster && r.totaalVerkopen > 0) {
    const kosten = r.rijen.reduce((x, y) => x + y.kosten, 0);
    const waarde = r.rijen.reduce((x, y) => x + y.waarde, 0);
    const roas = kosten > 0 ? waarde / kosten : null;
    const perVerkoop = r.totaalVerkopen > 0 ? kosten / r.totaalVerkopen : null;
    uit.push({
      soort: "winstgevendheid", object: "het account", titel: "Winstgevendheid op gemeten verkopen",
      onderbouwing: `Over ${venster} (${vensterLabel}): ${verkopenTekst(r.totaalVerkopen)}, verkoopwaarde ${formatBedrag(waarde, invoer.valuta, { decimalen: 0 })} op ${formatBedrag(kosten, invoer.valuta, { decimalen: 0 })} kosten: ROAS op verkopen ${roas === null ? "n.v.t." : nl(roas, 2)}${perVerkoop !== null ? `, kosten per verkoop ${formatBedrag(perVerkoop, invoer.valuta, { decimalen: 0 })}` : ""}${tegenBreakEven(roas, null)}.${band === null ? " Zonder marge is er geen break-even: geen oordeel over winst." : invoer.marge!.opgegeven ? "" : " De marge is niet opgegeven: break-even staat als band, geen vonnis."}`,
      vraag: "Bevat de gemeten verkoopwaarde alle verkopen die uit de advertenties komen (ook telefonisch en offline), en welke brutomarge geldt echt?",
      zekerheid, verkopen: r.totaalVerkopen,
    });
  }

  // 0b. De onderkant (jury maandrun 18 december 2026, punt 4): de campagnes met minstens MIN_VERKOPEN_RANGORDE gemeten
  //     verkopen die ONDER break-even liggen bij elke marge in de band (of bij de marge van de klant), met de som van hun kosten
  //     en hun aandeel in de kosten over het venster; daarnaast de campagnes met noemenswaardige kosten en geen enkele verkoop.
  //     Draait het oordeel bij een maand meer of minder in het venster, dan staat dat bij de campagne (de som telt het venster
  //     zelf, zoals de jury: alleen de omslag noemen, niet weglaten). Geen rangorde maar een blok: wat de top niet laat zien.
  //     Jury 19 december 2026, punt 5: alleen campagnes die nog lopen (een gestopte heet "al gestopt", met de laatste
  //     kostendag); een campagne onder een afspraak met de klant staat er met die afspraak en is geen "geld dat terug kan";
  //     bij een rode meting geen "geld dat terug kan" (dat is een besluit op een meting die niet klopt); de kop telt hetzelfde
  //     als de tekst; bij een omslag in het venster staan beide delen erbij.
  if (band && r.venster && r.totaalVerkopen > 0) {
    const grens = 1 / band[band.length - 1];
    const kostenTotaal = r.rijen.reduce((a, x) => a + x.kosten, 0);
    const onderAlle = r.rijen.filter((x) => x.verkopen >= MIN_VERKOPEN_RANGORDE && x.roas !== null && breakEvenOordeel(x.roas, band) === "onder");
    const zonderAlle = r.rijen.filter((x) => x.verkopen <= 0 && kostenTotaal > 0 && (x.kosten / kostenTotaal) * 100 >= ONDER_ZONDER_VERKOOP_MIN_AANDEEL);
    const onder = onderAlle.filter((x) => loopt(x.campagne));
    const zonderVerkoop = zonderAlle.filter((x) => loopt(x.campagne));
    const gestopt = [...onderAlle, ...zonderAlle].filter((x) => !loopt(x.campagne));
    const draait = (c: string) => varianten.some((vv) => { const y = roasIn(vv, c); return y !== null && breakEvenOordeel(y, band) !== "onder"; });
    const kostenOnder = onder.reduce((a, x) => a + x.kosten, 0);
    const geld = (x: number) => formatBedrag(x, invoer.valuta, { decimalen: 0 });
    const metAfspraak = (c: string) => { const a = afspraakVan(c); return a ? `, ${afspraakTekst(a)}` : ""; };
    const gestoptLijst = gestopt.slice(0, 4).map((x) => `${x.campagne} (${x.verkopen > 0 && x.roas !== null ? `ROAS ${nl(x.roas, 2)}, ` : ""}${laatsteKosten(x.campagne)}${metAfspraak(x.campagne)})`).join(", ") + (gestopt.length > 4 ? " en meer" : "");
    if ((onder.length > 0 || zonderVerkoop.length > 0) && kostenTotaal > 0) {
      const deelOnder = onder.length > 0
        ? `${geld(kostenOnder)} (${nl((kostenOnder / kostenTotaal) * 100, 1)}% van de kosten) in ${onder.length} ${onder.length === 1 ? "campagne" : "campagnes"} onder ROAS ${nl(grens, 2)} op gemeten verkopen${band.length > 1 ? ", dus onder break-even bij elke marge in de band" : ""}: ${onder.slice(0, 6).map((x) => { const b = breuk(x.campagne); return `${x.campagne} (ROAS ${nl(x.roas ?? 0, 2)}, ${verkopenTekst(x.verkopen)}${draait(x.campagne) ? "; bij een maand meer of minder in het venster niet meer onder" : ""}${b ? `; ${b}` : ""}${metAfspraak(x.campagne)})`; }).join(", ")}${onder.length > 6 ? " en meer" : ""}`
        : "";
      const deelZonder = zonderVerkoop.length > 0 ? `${onder.length > 0 ? "; daarnaast " : ""}zonder één gemeten verkoop: ${zonderVerkoop.slice(0, 4).map((x) => `${x.campagne} (${geld(x.kosten)}${metAfspraak(x.campagne)})`).join(", ")}` : "";
      const open = [...onder, ...zonderVerkoop];
      const beschermd = open.filter((x) => afspraakVan(x.campagne));
      const kop = open.length === 1 ? open[0].campagne
        : onder.length === 0 ? `${zonderVerkoop.length} campagnes zonder gemeten verkoop`
          : `${onder.length} ${onder.length === 1 ? "campagne" : "campagnes"}${zonderVerkoop.length > 0 ? `, plus ${zonderVerkoop.length} zonder gemeten verkoop` : ""}`;
      const basisVraag = "Brengen deze campagnes iets op dat de meting niet ziet (verkopen buiten de website, herhaalaankopen, merkbekendheid)?";
      uit.push({
        soort: "onder_break_even", object: kop, titel: "Onder break-even op verkopen",
        onderbouwing: `Over ${venster}: ${deelOnder}${deelZonder}.${gestopt.length > 0 ? ` Al gestopt, dus geen geld meer dat terug kan: ${gestoptLijst}.` : ""}${naMeetfix}`,
        vraag: invoer.metingRood
          ? `${basisVraag} Zolang de meting rood is, besluiten we hier niets over budget; na de meetfix kijken we opnieuw.`
          : beschermd.length === open.length
            ? `${basisVraag} Ze vallen onder een afspraak met de klant; daarom geen voorstel om af te schalen.`
            : `${basisVraag} Zo niet, dan is dit het geld dat het eerst terug kan naar wat wel rendeert${beschermd.length > 0 ? `, behalve ${beschermd.map((x) => x.campagne).join(" en ")} (afspraak met de klant)` : ""}.`,
        zekerheid, verkopen: onder.reduce((a, x) => a + x.verkopen, 0),
      });
    } else if (gestopt.length > 0) {
      // Alleen nog gestopte campagnes onder break-even: geen open kans, wel genoemd bij het account.
      const acc = uit.find((k) => k.soort === "winstgevendheid");
      if (acc) acc.onderbouwing += ` Onder break-even op gemeten verkopen, maar al gestopt (geen geld meer dat terug kan): ${gestoptLijst}.`;
    }
  }

  // 1. Rendement op verkopen: de bovenste drie, met het aantal verkopen en hun plaats.
  // Jury maandrun 18 december 2026, verbeterpunt 1: een kans op een campagne die niet meer loopt (niet aan in de laatste
  // sync, of zonder kosten in de focusmaand) is geen kans. De rangorde zelf blijft over alle campagnes (de plaats klopt).
  // Jury 19 december 2026, punt 5: ook niet zonder één euro in de lopende maand (loopt), en een omslag in het venster erbij.
  if (metVerkopen.length >= 2) {
    for (const x of metVerkopen.filter((y) => loopt(y.campagne)).slice(0, 3)) {
      const i = metVerkopen.indexOf(x);
      const b = breuk(x.campagne);
      uit.push({
        soort: "rendement_verkopen", object: x.campagne, titel: "Rendement op verkopen",
        onderbouwing: `Plaats ${i + 1} van ${metVerkopen.length} campagnes met minstens ${MIN_VERKOPEN_RANGORDE} verkopen op rendement (${venster}): ROAS op verkopen ${nl(x.roas ?? 0, 2)} op ${verkopenTekst(x.verkopen)}${bedrag(x)}${tegenBreakEven(x.roas, x.campagne)}.${b ? ` In het venster: ${b}.` : ""} Een rangorde, geen omzetbelofte${x.verkopen < DREMPELS.kansMinVerkopen ? `: onder ${DREMPELS.kansMinVerkopen} verkopen kan een enkele order de volgorde omdraaien` : ""}.`,
        vraag: `Klopt het dat de verkopen van ${x.campagne} echte orders zijn (geen dubbele of geïmporteerde telling), en is daar marge op?`,
        zekerheid, verkopen: x.verkopen,
      });
    }
  }

  // 2. Verlies door budget bij een campagne in de bovenste helft van die rangorde.
  // "Bovenste helft" alleen bij een plaats tot en met floor(n/2): plaats 5 van 9 is de mediaan, niet de bovenste helft
  // (jury 12 december, verbeterpunt 6).
  // Jury 19 december 2026, punt 5: geen budgetkans op een gestopte campagne, op een campagne die de actiekeuze bevriest of
  // waarvan ze de opschaling schrapte (budgetGeblokkeerd), of in een account dat stilstaat (eerst de stilstand).
  const boven = new Set(metVerkopen.slice(0, Math.floor(metVerkopen.length / 2)).map((x) => x.campagne));
  for (const isr of invoer.impressieAandeel ?? []) {
    const c = s(isr.campaign_name);
    if (maandVan(isr.month) !== invoer.focusMaand || !boven.has(c)) continue;
    if (invoer.stilstandSinds || !loopt(c) || invoer.budgetGeblokkeerd?.has(sleutel(c))) continue;
    // Staat er al een budgetactie op deze campagne in de actietabel, dan niet nog eens als kans (klein 3).
    if (invoer.budgetActieCampagnes?.has(c.toLowerCase())) continue;
    // Eén oordeel per campagne: een verliespost of een campagne zonder schaalkans krijgt geen budgetkans.
    if (invoer.geenSchaalkans?.has(c.toLowerCase())) continue;
    const verlies = n(isr.search_budget_lost_is) * 100;
    if (verlies < DREMPELS.budgetverliesSignaal) continue;
    const x = metVerkopen.find((y) => y.campagne === c)!;
    uit.push({
      soort: "budgetverlies", object: c, titel: "Budget volgen op verkopen",
      onderbouwing: `Verliest in ${maandTekst(invoer.focusMaand)} ${nl(verlies)}% van de vertoningen op budget, en staat in de bovenste helft op rendement op verkopen (plaats ${metVerkopen.indexOf(x) + 1} van ${metVerkopen.length}, ${verkopenTekst(x.verkopen)}, ${venster}${tegenBreakEven(x.roas, x.campagne)}).${naMeetfix}`,
      vraag: `Mag ${c} een stap van hooguit ${DREMPELS.budgetWijzigingMin}% meer budget krijgen, en waar mag dat geld vandaan komen?`,
      zekerheid, verkopen: x.verkopen,
    });
  }

  // 3. Merken in de catalogus waarvan geen enkel product in een campagne staat.
  if (invoer.catalogus && invoer.catalogus.length > 0) {
    const perMerk = new Map<string, { totaal: number; zonder: number }>();
    for (const p of invoer.catalogus) {
      const merk = s(p.brand);
      if (!merk) continue;
      const t = perMerk.get(merk) ?? { totaal: 0, zonder: 0 };
      t.totaal += 1;
      if (/not_eligible_in_any_campaign/i.test(s(p.issues))) t.zonder += 1;
      perMerk.set(merk, t);
    }
    const merken = [...perMerk.entries()].filter(([, t]) => t.totaal > 0 && t.zonder === t.totaal).sort((a, b) => b[1].totaal - a[1].totaal || a[0].localeCompare(b[0]));
    // Eén getal met de catalogusdiagnose (jury 12 december, punt 8): alle producten in geen enkele campagne, en welk deel
    // daarvan van merken zonder campagne is.
    const inGeenCampagne = invoer.catalogus.filter((p) => /not_eligible_in_any_campaign/i.test(s(p.issues))).length;
    if (merken.length > 0) {
      const producten = merken.reduce((a, [, t]) => a + t.totaal, 0);
      uit.push({
        soort: "merk_zonder_campagne", object: merken.slice(0, 5).map(([m]) => m).join(", "), titel: "Merken zonder campagne",
        onderbouwing: `${merken.length} ${merken.length === 1 ? "merk" : "merken"} in de catalogus (${nl(producten)} producten) ${merken.length === 1 ? "staat" : "staan"} in geen enkele campagne: ${merken.slice(0, 5).map(([m, t]) => `${m} (${nl(t.totaal)})`).join(", ")}${merken.length > 5 ? " en meer" : ""}. Van de ${nl(inGeenCampagne)} producten in geen enkele campagne zijn er ${nl(producten)} van deze merken. Dat is een keuze over het assortiment, geen fout in de feed.`,
        vraag: "Zijn deze merken leverbaar en mogen ze in Shopping, of zijn ze bewust weggelaten?",
        zekerheid: "middel", verkopen: null,
      });
    }
  }

  // 4. Search-campagnes met kosten in de focusmaand zonder één doelgroep.
  if (invoer.campagnesMetDoelgroep && invoer.campagnesMetDoelgroep.size > 0) {
    const types = new Map((invoer.campagneMeta ?? []).map((m) => [s(m.campaign_name), s(m.campaign_type).toUpperCase()] as const));
    const kosten = new Map<string, number>();
    for (const c of invoer.campagnes) if (maandVan(c.month) === invoer.focusMaand) kosten.set(s(c.campaign_name), (kosten.get(s(c.campaign_name)) ?? 0) + n(c.cost));
    const zonder = [...kosten.entries()].filter(([c, k]) => k > 0 && (types.get(c) ?? s(invoer.campagnes.find((r) => s(r.campaign_name) === c)?.campaign_type).toUpperCase()) === "SEARCH" && !invoer.campagnesMetDoelgroep!.has(c))
      .sort((a, b) => b[1] - a[1]).map(([c]) => c);
    if (zonder.length > 0) {
      uit.push({
        soort: "search_zonder_doelgroep", object: zonder.slice(0, 3).join(", "), titel: "Doelgroepen in observatie op Search",
        onderbouwing: `Bij ${zonder.length} Search-${zonder.length === 1 ? "campagne" : "campagnes"} met kosten in ${maandTekst(invoer.focusMaand)} staat in de gesynchroniseerde data geen doelgroep op advertentiegroepniveau: ${zonder.slice(0, 3).join(", ")}${zonder.length > 3 ? " en meer" : ""}. Doelgroepen op campagneniveau en doelgroepen zonder vertoningen ziet de sync niet. Staan er echt geen, dan kost een doelgroep in observatie niets en laat hij na een maand zien welke bezoekers beter converteren.`,
        vraag: "Klopt het dat hier geen doelgroep op staat, ook niet op campagneniveau? Zo ja: mogen we de remarketinglijsten en de klantenlijst in observatie aan deze campagnes hangen (zonder bod)?",
        zekerheid: "middel", verkopen: null,
      });
    }
  }

  // Een recente wijziging gaat voor: een budgetkans draait die niet terug (de andere soorten zijn een vraag of een
  // toevoeging in observatie, geen ingreep op budget of bod).
  for (const k of uit) {
    if (k.soort !== "budgetverlies") continue;
    const objecten = k.object.split(", ");
    for (const o of objecten) {
      const w = invoer.wijzigingen?.get(o.toLowerCase());
      if (!w) continue;
      const vanaf = addDays(w.datum, DREMPELS.kansWijzigingDagen);
      if (vanaf <= invoer.vandaag) {
        // Ouder dan het venster maar in of na de focusmaand: niet aanhouden, wel noemen (klein 2).
        if (w.datum >= `${invoer.focusMaand}-01`) k.onderbouwing += ` Let op: ${o} is op ${w.datum} gewijzigd (${w.soorten.join(", ")}); weeg dat mee.`;
        continue;
      }
      k.aangehouden = { reden: `${o} is op ${w.datum} gewijzigd (${w.soorten.join(", ")}); een kans draait die wijziging niet terug`, vanaf };
      // De vraag gaat dan over de wijziging, niet meer over extra budget: anders vraagt de kans alsnog om terug te draaien.
      k.vraag = `Was de wijziging van ${w.datum} aan ${o} bedoeld als blijvend? Dan valt deze kans weg; zo niet, dan bekijken we haar op zijn vroegst op ${vanaf}.`;
      break;
    }
  }
  return uit.slice(0, MAX_KANSEN);
}

/**
 * De dagcijfers na de focusmaand per campagne (jury 19 december 2026, punt 5): de laatste dag met kosten per campagne (ook
 * in de focusmaand), de campagnes met kosten na de focusmaand, en hoeveel dagen de lopende maand telt (t/m `eind`, de
 * laatste gesynchroniseerde dag). Uit de dagrijen die de route voor de lopende maand al leest (ads_campaign_daily). Zuiver.
 */
export function dagKostenUit(rijen: readonly Rij[], focusMaand: string, eind: string | null): KansenInvoer["dagKosten"] {
  if (!eind || rijen.length === 0) return null;
  const laatste = new Map<string, string>();
  const naFocus = new Set<string>();
  const focusEind = `${focusMaand}-31`;
  for (const r of rijen) {
    const d = s(r.date).slice(0, 10), c = s(r.campaign_name).toLowerCase();
    if (!c || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d > eind || !(n(r.cost) > 0)) continue;
    if ((laatste.get(c) ?? "") < d) laatste.set(c, d);
    if (d > focusEind) naFocus.add(c);
  }
  const eerste = maandPlus(focusMaand, 1);
  const dagenNaFocus = eind >= `${eerste}-01` ? Math.round((Date.parse(`${eind}T00:00:00Z`) - Date.parse(`${eerste}-01T00:00:00Z`)) / 86_400_000) + 1 : 0;
  return { laatste, naFocus, dagenNaFocus };
}

/** De marge van het blad (D19: van de klant of aangenomen), als fractie; null zonder margefeit. */
export function margeVoorKansen(blad: FeitenBlad): KansenInvoer["marge"] {
  const f = blad.feiten.find((x) => x.basis === BASIS_MARGE_KLANT) ?? blad.feiten.find((x) => x.basis === BASIS_MARGE_AANNAME);
  return f && f.waarde > 0 ? { fractie: f.waarde / 100, opgegeven: f.basis === BASIS_MARGE_KLANT } : null;
}

/**
 * De campagnes zonder schaalkans volgens de diagnoses (jury 12 december, verbeterpunt 6): de verliesposten (D11) en "budgetverlies,
 * maar geen kans om op te schalen" (D8). Sleutel in kleine letters, met de reden.
 */
export function geenSchaalkansUit(diagnoses: readonly Diagnose[]): Map<string, string> {
  const uit = new Map<string, string>();
  for (const d of diagnoses) {
    const reden = d.detector === "verlies" ? "een (mogelijke) verliespost" : d.detector === "budget" && /geen kans om op te schalen/.test(d.label) ? "geen kans om op te schalen" : null;
    if (!reden) continue;
    for (const c of d.campagnes ?? []) if (!uit.has(c.toLowerCase())) uit.set(c.toLowerCase(), reden);
  }
  return uit;
}

export const KANSEN_KOP = "## Kansen (rangorde met een vraag, geen omzetbelofte)";

/** De sectie voor het klantdocument; leeg als er geen kansen zijn. */
export function kansenSectie(kansen: readonly Kans[]): string {
  if (kansen.length === 0) return "";
  const regels = kansen.map((k, i) => {
    const kop = `${i + 1}. **${k.titel}: ${k.object}.**`;
    const zeker = k.zekerheid === "laag" ? " Zekerheid: laag (de meting is rood)." : "";
    const houd = k.aangehouden ? ` Aangehouden tot ${k.aangehouden.vanaf}: ${k.aangehouden.reden}.` : "";
    return `${kop} ${k.onderbouwing}${zeker}${houd} Vraag: ${k.vraag}`;
  });
  return [KANSEN_KOP, "", ...regels].join("\n");
}
