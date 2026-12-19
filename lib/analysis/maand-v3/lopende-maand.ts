// "SINDS DE FOCUSMAAND": de lopende maand naast de focusmaand (jury maandrun 18 december 2026, verbeterpunt 10).
//
// De maandanalyse gaat over de laatste volle maand, maar draait midden in de volgende. Op de runs van 18 december stond
// december nergens, terwijl het er op alle drie toe deed: een webshop met een veel lagere ROAS dan in november en een dag
// zonder één conversie, een webshop met een lagere ROAS na een eigen doelverlaging, en een leadaccount met een campagne die
// net gepauzeerd was. Dit blok zet dat bovenaan, uit code:
//   - per dag: kosten, conversies en (alleen als de waarde te lezen is) de ROAS, de lopende maand tegen de focusmaand;
//   - dagen zonder conversies met kosten, als de focusmaand minstens MIN_CONVERSIES_PER_DAG_NULDAG conversies per dag had
//     (daaronder is een dag zonder conversies gewoon, geen signaal);
//   - de eigen pauzes, heractivaties en doelwijzigingen sinds de focusmaand bij naam, de budgetwijzigingen als aantal.
// Vandaag telt niet mee (de dag is onaf). Een tussenstand, geen oordeel: de focusmaand blijft de basis van de analyse.
//
// Schaal (review 18 december 2026, punt 10: de vorige kop noemde ads_account_daily en ~62 rijen, dat klopte niet): de route
// leest ads_campaign_daily (laadCampagneDagen) van de focusmaand, of van de vroegste evaluatiedatum min RECENT_DAGEN als die
// eerder ligt, tot gisteren: campagnes met activiteit maal dagen, gepagineerd en begrensd op MAX_CAMPAGNE_DAGRIJEN (50.000).
// Een account met 200 actieve campagnes en ~50 dagen is ~10.000 rijen; de grens komt pas bij ~1.000 actieve campagnes.
// Afgekapt (oplopend op datum, dus de laatste dagen ontbreken): geen blok en geen meting, alleen een waarschuwing in de log.
// accountDagenUitCampagnes telt per datum op; hier geen werk per campagne. Bij 2000 accounts: 2000 gegrensde lezingen, één
// per analyse, in de eigen analyse van elk account. Zuiver; getest in lib/analysis/maand-v3/__lopende_maand_1218_test.ts.

import { formatBedrag } from "@/lib/format/bedrag";
import { MAANDNAMEN, maandTekst } from "./feitenblad";
import { wijzigingTekst, type EigenWijziging } from "./recente-wijzigingen";

type Rij = Record<string, unknown>;

/** Onder dit aantal conversies per dag in de focusmaand is een dag zonder conversies geen signaal. Eigen afleiding: bij een gemiddelde van 3 is een dag met 0 ongeveer 5% kans (Poisson). */
export const MIN_CONVERSIES_PER_DAG_NULDAG = 3;
/** Een dag zonder conversies telt alleen met minstens dit deel van de gemiddelde dagkosten van de focusmaand (geen dag waarop alles stil lag). */
export const MIN_KOSTEN_AANDEEL_NULDAG = 0.5;
/** Hoeveel nuldagen en wijzigingen het blok bij naam noemt. */
const MAX_GENOEMD = 4;

export interface LopendeMaandInvoer {
  /** De focusmaand ("2026-11"). */
  focusMaand: string;
  /** De analysedatum ("2026-12-18"); die dag zelf telt niet mee. */
  vandaag: string;
  /** De dagen van het account (accountDagenUitCampagnes): date, cost, conversions, conversions_value (de focusmaand en de dagen erna). */
  dagen: readonly Rij[];
  /** De eigen wijzigingen (recente-wijzigingen.ts, zonder Auto-Apply). */
  wijzigingen: readonly EigenWijziging[];
  valuta: string | null;
  /** Is de conversiewaarde te lezen (geen rode meting, geen verborgen waarde)? Anders geen ROAS. */
  toonWaarde: boolean;
}

export interface LopendeMaand {
  /** Eén regel voor bovenaan (de klantversie), of null zonder lopende maand. */
  kop: string | null;
  /** De sectie "## Sinds <focusmaand>", of "" zonder lopende maand. */
  sectie: string;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const komma = (x: number, d: number) => x.toFixed(d).replace(".", ",");
const dagTekst = (iso: string, metJaar = false) => `${Number(iso.slice(8, 10))} ${MAANDNAMEN[Number(iso.slice(5, 7)) - 1]}${metJaar ? ` ${iso.slice(0, 4)}` : ""}`;

interface Som { dagen: number; kosten: number; conversies: number; waarde: number }
const som = (rijen: readonly Rij[]): Som => ({
  dagen: rijen.length,
  kosten: rijen.reduce((a, r) => a + n(r.cost), 0),
  conversies: rijen.reduce((a, r) => a + n(r.conversions), 0),
  waarde: rijen.reduce((a, r) => a + n(r.conversions_value), 0),
});

/** Het blok "Sinds de focusmaand" (zie de kop). Leeg zonder dagen na de focusmaand. */
export function lopendeMaandBlok(inv: LopendeMaandInvoer): LopendeMaand {
  const focusEind = `${inv.focusMaand}-31`;
  const datum = (r: Rij) => s(r.date).slice(0, 10);
  const perDatum = new Map<string, Rij>();
  for (const r of inv.dagen) if (/^\d{4}-\d{2}-\d{2}$/.test(datum(r))) perDatum.set(datum(r), r);
  const alle = [...perDatum.values()].sort((a, b) => datum(a).localeCompare(datum(b)));
  const focus = alle.filter((r) => datum(r).slice(0, 7) === inv.focusMaand);
  const lopend = alle.filter((r) => datum(r) > focusEind && datum(r) < inv.vandaag);
  if (lopend.length === 0) return { kop: null, sectie: "" };
  const [f, l] = [som(focus), som(lopend)];
  const eerste = datum(lopend[0]), laatste = datum(lopend[lopend.length - 1]);
  const bedrag = (x: number) => formatBedrag(x, inv.valuta, { decimalen: x >= 100 ? 0 : 2 });
  const focusNaam = maandTekst(inv.focusMaand);
  const kort = MAANDNAMEN[Number(inv.focusMaand.slice(5, 7)) - 1];

  const roasL = inv.toonWaarde && l.kosten > 0 && l.waarde > 0 ? l.waarde / l.kosten : null;
  const roasF = inv.toonWaarde && f.kosten > 0 && f.waarde > 0 ? f.waarde / f.kosten : null;
  const perDag = (x: Som, k: "kosten" | "conversies") => (x.dagen > 0 ? x[k] / x.dagen : 0);

  // Dagen zonder conversies, alleen waar dat een signaal is.
  const fConv = perDag(f, "conversies"), fKost = perDag(f, "kosten");
  const nuldagen = f.dagen > 0 && fConv >= MIN_CONVERSIES_PER_DAG_NULDAG
    ? lopend.filter((r) => n(r.conversions) === 0 && n(r.cost) >= MIN_KOSTEN_AANDEEL_NULDAG * fKost)
    : [];

  // De eigen wijzigingen sinds de focusmaand: pauzes, heractivaties en doelen bij naam; budgetten als aantal.
  const sinds = inv.wijzigingen.filter((w) => w.datum > focusEind && w.datum < inv.vandaag);
  const bijNaam = sinds.filter((w) => w.soort === "gepauzeerd" || w.soort === "geactiveerd" || w.soort === "doel_omhoog" || w.soort === "doel_omlaag")
    .sort((a, b) => Number(b.soort === "gepauzeerd") - Number(a.soort === "gepauzeerd") || b.datum.localeCompare(a.datum));
  const budgetten = sinds.filter((w) => w.soort === "budget_omhoog" || w.soort === "budget_omlaag").length;
  const wijzigingZin = (w: EigenWijziging) => `${dagTekst(w.datum)}: ${w.soort === "gepauzeerd" ? "gepauzeerd" : w.soort === "geactiveerd" ? "aangezet" : wijzigingTekst(w)} in "${w.campagne}"`;

  const vergelijking = [
    `kosten ${bedrag(perDag(l, "kosten"))} per dag (${kort}: ${bedrag(fKost)})`,
    `conversies ${komma(perDag(l, "conversies"), 1)} per dag (${kort}: ${komma(fConv, 1)})`,
    ...(roasL !== null && roasF !== null ? [`ROAS ${komma(roasL, 2)} (${kort}: ${komma(roasF, 2)})`] : []),
  ];
  const sectie = [
    `## Sinds ${focusNaam} (de lopende maand, ${dagTekst(eerste)} t/m ${dagTekst(laatste, true)})`, "",
    `- Per dag: ${vergelijking.join("; ")}.`,
    ...(nuldagen.length > 0 ? [`- Dagen zonder conversies, met kosten: ${nuldagen.slice(0, MAX_GENOEMD).map((r) => `${dagTekst(datum(r))} (${bedrag(n(r.cost))})`).join(", ")}${nuldagen.length > MAX_GENOEMD ? ` en ${nuldagen.length - MAX_GENOEMD} meer` : ""}. Controleer de meting van die dag voordat er iets wordt bijgestuurd.`] : []),
    ...(bijNaam.length > 0 || budgetten > 0 ? [`- Eigen wijzigingen sinds ${kort}: ${[...bijNaam.slice(0, MAX_GENOEMD).map(wijzigingZin), ...(budgetten > 0 ? [`${budgetten} budgetwijziging${budgetten === 1 ? "" : "en"}`] : [])].join("; ")}.`] : []),
    `- Een tussenstand: de analyse hieronder gaat over ${focusNaam}; de lopende maand is nog niet af${inv.toonWaarde ? "" : ", en de conversiewaarde staat hier bewust niet (zie de meting)"}.`,
  ].join("\n");

  // De kop: eerst wat bijsturing vraagt (een pauze, een nuldag), dan het niveau.
  const kopDelen = [
    ...bijNaam.filter((w) => w.soort === "gepauzeerd").slice(0, 1).map((w) => `"${w.campagne}" is op ${dagTekst(w.datum)} gepauzeerd`),
    ...(nuldagen.length > 0 ? [`${nuldagen.slice(0, 2).map((r) => dagTekst(datum(r))).join(" en ")} zonder conversies`] : []),
    roasL !== null && roasF !== null
      ? `ROAS ${komma(roasL, 2)} tegen ${komma(roasF, 2)} in ${kort}`
      : `${komma(perDag(l, "conversies"), 1)} conversies per dag tegen ${komma(fConv, 1)} in ${kort}`,
    ...bijNaam.filter((w) => w.soort === "doel_omhoog" || w.soort === "doel_omlaag").slice(0, 1).map((w) => `${wijzigingTekst(w)} op ${dagTekst(w.datum)}`),
  ];
  return { kop: `Sinds ${kort} (t/m ${dagTekst(laatste)}): ${kopDelen.join("; ")}.`, sectie };
}

/**
 * De dagen van het account uit de dagrijen per campagne (ads_campaign_daily, laadCampagneDagen): per datum opgeteld. Zo
 * hoeft de maandroute geen tweede dagtabel te lezen (ads_account_daily staat in MAAND_LEEST_NIET, lib/sync/volledigheid.ts).
 */
export function accountDagenUitCampagnes(rijen: readonly Rij[]): Rij[] {
  const per = new Map<string, { date: string; cost: number; conversions: number; conversions_value: number }>();
  for (const r of rijen) {
    const d = s(r.date).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
    const t = per.get(d) ?? { date: d, cost: 0, conversions: 0, conversions_value: 0 };
    t.cost += n(r.cost); t.conversions += n(r.conversions); t.conversions_value += n(r.conversions_value);
    per.set(d, t);
  }
  return [...per.values()].sort((a, b) => a.date.localeCompare(b.date));
}
