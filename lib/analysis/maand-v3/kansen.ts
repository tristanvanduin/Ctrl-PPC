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
//      laatste maand met verkopen, met het AANTAL verkopen erbij. Een verkoop is een conversie van een actie met de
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
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__kansen_test.ts.

import { maandPlus } from "@/lib/eval/cijfercontrole";
import { formatBedrag } from "@/lib/format/bedrag";
import { addDays } from "@/lib/reporting-date";
import { DREMPELS } from "./drempels";
import { BASIS_MARGE_AANNAME, BASIS_MARGE_KLANT } from "./diagnose-feiten";
import type { Diagnose } from "./diagnose-types";
import type { FeitenBlad } from "./feitenblad";

type Rij = Record<string, unknown>;

export type KansSoort = "winstgevendheid" | "rendement_verkopen" | "budgetverlies" | "merk_zonder_campagne" | "search_zonder_doelgroep";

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
/** Zoveel maanden telt het venster van het rendement op verkopen (tot en met de laatste maand met verkopen). */
export const KANS_VENSTER_MAANDEN = 6;

export interface VerkoopRendement { campagne: string; kosten: number; verkopen: number; waarde: number; roas: number | null }

/** De categorieën van Google (conversion_action.category) die een verkoop zijn. */
export const VERKOOP_CATEGORIEEN: ReadonlySet<string> = new Set(["PURCHASE", "STORE_SALE", "SUBSCRIBE_PAID", "CONVERTED_LEAD"]);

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
 * Per campagne de verkopen (conversies van acties met meer dan DREMPELS.orderMinWaardePerConversie waarde per conversie in
 * die maand en campagne), hun waarde en de kosten, over het venster. Het venster eindigt op de laatste maand t/m de
 * focusmaand met verkopen in het account: bij een import die in de focusmaand ontbreekt, telt die maand niet als
 * "kosten zonder verkopen" (anders zakt elke campagne met dezelfde fout).
 */
export function rendementOpVerkopen(invoer: Pick<KansenInvoer, "focusMaand" | "campagnes" | "actieMaanden" | "acties">): { venster: { van: string; tot: string } | null; rijen: VerkoopRendement[]; totaalVerkopen: number } {
  const verkoopMaanden = new Set<string>();
  const isVerkoop = verkoopTeller(invoer.acties);
  for (const r of invoer.actieMaanden ?? []) {
    const m = maandVan(r.month);
    if (m <= invoer.focusMaand && isVerkoop(r)) verkoopMaanden.add(m);
  }
  const tot = [...verkoopMaanden].sort().at(-1);
  if (!tot) return { venster: null, rijen: [], totaalVerkopen: 0 };
  const van = maandPlus(tot, -(KANS_VENSTER_MAANDEN - 1));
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
  return { venster: { van, tot }, rijen, totaalVerkopen: totaal };
}

/** Een maand als "juni 2026". */
const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
const maandTekst = (m: string) => `${MAANDEN[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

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
  const breakEven = invoer.marge && invoer.marge.fractie > 0 ? 1 / invoer.marge.fractie : null;
  const tegenBreakEven = (roas: number | null) => (breakEven === null || roas === null ? ""
    : roas >= breakEven ? `, boven break-even (ROAS ${nl(breakEven, 2)} bij ${nl(invoer.marge!.fractie * 100)}% marge)` : `, ONDER break-even (ROAS ${nl(breakEven, 2)} bij ${nl(invoer.marge!.fractie * 100)}% marge): op deze marge verlies`);
  if (r.venster && r.totaalVerkopen > 0) {
    const kosten = r.rijen.reduce((x, y) => x + y.kosten, 0);
    const waarde = r.rijen.reduce((x, y) => x + y.waarde, 0);
    const roas = kosten > 0 ? waarde / kosten : null;
    const perVerkoop = r.totaalVerkopen > 0 ? kosten / r.totaalVerkopen : null;
    uit.push({
      soort: "winstgevendheid", object: "het account", titel: "Winstgevendheid op gemeten verkopen",
      onderbouwing: `Over ${venster} (de maanden met gemeten verkopen): ${verkopenTekst(r.totaalVerkopen)}, verkoopwaarde ${formatBedrag(waarde, invoer.valuta, { decimalen: 0 })} op ${formatBedrag(kosten, invoer.valuta, { decimalen: 0 })} kosten: ROAS op verkopen ${roas === null ? "n.v.t." : nl(roas, 2)}${perVerkoop !== null ? `, kosten per verkoop ${formatBedrag(perVerkoop, invoer.valuta, { decimalen: 0 })}` : ""}${tegenBreakEven(roas)}.${breakEven === null ? " Zonder marge is er geen break-even: geen oordeel over winst." : invoer.marge!.opgegeven ? "" : " De marge is een aanname, geen opgave van de klant."}`,
      vraag: "Bevat de gemeten verkoopwaarde alle verkopen die uit de advertenties komen (ook telefonisch en offline), en welke brutomarge geldt echt?",
      zekerheid, verkopen: r.totaalVerkopen,
    });
  }

  // 1. Rendement op verkopen: de bovenste drie, met het aantal verkopen en hun plaats.
  if (metVerkopen.length >= 2) {
    for (const [i, x] of metVerkopen.slice(0, 3).entries()) {
      uit.push({
        soort: "rendement_verkopen", object: x.campagne, titel: "Rendement op verkopen",
        onderbouwing: `Plaats ${i + 1} van ${metVerkopen.length} campagnes met minstens ${MIN_VERKOPEN_RANGORDE} verkopen op rendement (${venster}): ROAS op verkopen ${nl(x.roas ?? 0, 2)} op ${verkopenTekst(x.verkopen)}${bedrag(x)}${tegenBreakEven(x.roas)}. Een rangorde, geen omzetbelofte${x.verkopen < DREMPELS.kansMinVerkopen ? `: onder ${DREMPELS.kansMinVerkopen} verkopen kan een enkele order de volgorde omdraaien` : ""}.`,
        vraag: `Klopt het dat de verkopen van ${x.campagne} echte orders zijn (geen dubbele of geïmporteerde telling), en is daar marge op?`,
        zekerheid, verkopen: x.verkopen,
      });
    }
  }

  // 2. Verlies door budget bij een campagne in de bovenste helft van die rangorde.
  // "Bovenste helft" alleen bij een plaats tot en met floor(n/2): plaats 5 van 9 is de mediaan, niet de bovenste helft
  // (jury 12 december, verbeterpunt 6).
  const boven = new Set(metVerkopen.slice(0, Math.floor(metVerkopen.length / 2)).map((x) => x.campagne));
  for (const isr of invoer.impressieAandeel ?? []) {
    const c = s(isr.campaign_name);
    if (maandVan(isr.month) !== invoer.focusMaand || !boven.has(c)) continue;
    // Staat er al een budgetactie op deze campagne in de actietabel, dan niet nog eens als kans (klein 3).
    if (invoer.budgetActieCampagnes?.has(c.toLowerCase())) continue;
    // Eén oordeel per campagne: een verliespost of een campagne zonder schaalkans krijgt geen budgetkans.
    if (invoer.geenSchaalkans?.has(c.toLowerCase())) continue;
    const verlies = n(isr.search_budget_lost_is) * 100;
    if (verlies < DREMPELS.budgetverliesSignaal) continue;
    const x = metVerkopen.find((y) => y.campagne === c)!;
    uit.push({
      soort: "budgetverlies", object: c, titel: "Budget volgen op verkopen",
      onderbouwing: `Verliest in ${maandTekst(invoer.focusMaand)} ${nl(verlies)}% van de vertoningen op budget, en staat in de bovenste helft op rendement op verkopen (plaats ${metVerkopen.indexOf(x) + 1} van ${metVerkopen.length}, ${verkopenTekst(x.verkopen)}, ${venster}${tegenBreakEven(x.roas)}).${naMeetfix}`,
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
