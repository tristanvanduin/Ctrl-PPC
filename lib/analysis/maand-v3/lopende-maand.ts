// DE LOPENDE MAAND naast de focusmaand (jury maandrun 18 december 2026, verbeterpunt 10; opnieuw opgebouwd na de jury van 19 december, zie hieronder).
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

// Jury maandrun 19 december 2026, verbeterpunt 4 (de lopende maand opnieuw): het blok las de lopende maand op drie
// accounts verkeerd.
//   - Een webshop gaf sinds de 12e niets meer uit; het blok kende alleen dagen MET een rij, noemde "t/m 11 december" en
//     een gemiddelde per dag met een halve laatste dag erin, en de hoofdactie was een budgetverhoging. Nu telt elke kalenderdag tot
//     min(gisteren, google_dag_stand.tot) mee, een dag zonder rij is 0; twee of meer dagen zonder kosten aan het eind zijn
//     een STILSTAND: die staat eerst in de kop, wordt actie 1 (metStilstand) en zet elke budget- en biedactie op "niet nu".
//     Een halve laatste dag (minder dan MIN_KOSTEN_AANDEEL_NULDAG van het gemiddelde ervoor) telt niet mee in het gemiddelde.
//   - Een webshop stond alleen tegen november ("Sinds november": een daling), terwijl dezelfde dagen van vorig jaar
//     slechter waren. Nu eerst dezelfde dagen van vorig jaar, dan de focusmaand, met het label "December t/m 18".
//   - Een leadaccount: de focusmaand kwam uit dagrijen die deels een week oud waren (lager per dag dan de
//     maandtabel). Nu de focusmaand uit de maandtabel (focusMaandTotaal). Steeg de maandwaarde na de oudste dagrij (de
//     import kwam later binnen, syncGroei), dan is de HELE focusmaand voorlopig, met het bedrag erbij. Een pauze staat
//     alleen in de kop als die campagne minstens PAUZE_MIN_AANDEEL procent van de conversies van de focusmaand had (de
//     gepauzeerde campagne had er 0: een vals verband met de daling).
//   - Telt de kolom Conversies meer dan verkopen (gemengd), dan per dag de VERKOPEN (uit de maandtabel per actie), tenzij
//     die via een import later binnenkomen (verkopenVoorlopig): dan zegt de lopende maand nog niets over verkopen.
//
// Schaal (2000 accounts, AGENTS.md): per analyse twee begrensde lezingen van ads_campaign_daily (de lopende maand en
// dezelfde dagen van vorig jaar, elk hoogstens ~31 dagen maal de actieve campagnes, MAX_CAMPAGNE_DAGRIJEN) en één rij van
// google_dag_stand; de verkopen komen uit de maandtabel per actie die de route al leest. Hier alleen werk per dag (hoogstens
// 31), niets per campagne behalve één opzoeking per genoemde pauze. Zuiver; getest in __lopende_maand_1218_test.ts en
// __jury_1219_lopende_maand_kansen_test.ts.

import { formatBedrag } from "@/lib/format/bedrag";
import { addDays } from "@/lib/reporting-date";
import { MAANDNAMEN, maandTekst } from "./feitenblad";
import { wijzigingTekst, type EigenWijziging } from "./recente-wijzigingen";
import { MAX_ACTIES, WIE_MET_KLANT, type ActieKeuze, type Actierij } from "./format";
import { verkoopTeller } from "./kansen";

type Rij = Record<string, unknown>;

/** Onder dit aantal conversies per dag in de focusmaand is een dag zonder conversies geen signaal. Eigen afleiding: bij een gemiddelde van 3 is een dag met 0 ongeveer 5% kans (Poisson). */
export const MIN_CONVERSIES_PER_DAG_NULDAG = 3;
/** Een dag zonder conversies telt alleen met minstens dit deel van de gemiddelde dagkosten van de focusmaand (geen dag waarop alles stil lag). Ook de grens van een halve laatste dag. */
export const MIN_KOSTEN_AANDEEL_NULDAG = 0.5;
/** Zoveel dagen zonder kosten aan het eind van de lopende maand zijn een stilstand (jury 19 december 2026: één dag kan een betaling of een feestdag zijn, twee op rij niet meer). */
export const STILSTAND_MIN_DAGEN = 2;
/**
 * Zoveel dagen zonder kosten zijn altijd een stilstand, ook als de focusmaand een even lang gat had (een week zonder één
 * uitgave is geen advertentieschema meer). Eigen afleiding.
 */
export const STILSTAND_ALTIJD_DAGEN = 7;

/**
 * Het langste aaneengesloten gat zonder kosten TUSSEN twee dagen met kosten in de focusmaand (een dag zonder rij telt als 0).
 * Review ronde 12: een account met een advertentieschema op werkdagen, of feestdagen, heeft zulke gaten gewoon; de analyses op
 * de 1e-3e lezen dan een lopende maand van twee weekenddagen als stilstand. Zuiver.
 */
export function langsteNulGat(focusMaand: string, perDatum: ReadonlyMap<string, Rij>): number {
  const dagen: number[] = [];
  for (let d = `${focusMaand}-01`; d.slice(0, 7) === focusMaand; d = addDays(d, 1)) dagen.push(n(perDatum.get(d)?.cost));
  const eerste = dagen.findIndex((k) => k > 0.005);
  let laatste = -1;
  for (let i = dagen.length - 1; i >= 0; i--) if (dagen[i] > 0.005) { laatste = i; break; }
  let langste = 0, nu = 0;
  for (let i = eerste; eerste >= 0 && i <= laatste; i++) { if (dagen[i] > 0.005) nu = 0; else { nu += 1; if (nu > langste) langste = nu; } }
  return langste;
}
/** Een pauze staat alleen naast de cijfers in de kop als die campagne minstens dit aandeel (procent) van de conversies van de focusmaand had. */
export const PAUZE_MIN_AANDEEL = 10;
/** Kwam er na de oudste dagrij meer dan dit aandeel (procent) van de maandwaarde bij, dan is de hele focusmaand voorlopig. Herkomst: eigen afleiding, boven de afronding en de gewone naloop van een dag of twee. */
export const SYNC_GROEI_MIN_AANDEEL = 2;
/** Onder dit aandeel (procent) verkopen in de kolom Conversies is de kolom gemengd (zelfde grens als "telling gemengd": een tiende andere acties). */
export const VERKOPEN_MIN_AANDEEL_KOLOM = 90;
/** Het object van de stilstandsactie. */
export const STILSTAND_OBJECT = "Het hele account";
/** Hoeveel nuldagen en wijzigingen het blok bij naam noemt. */
const MAX_GENOEMD = 4;

export interface SyncGroei {
  /** Hoeveel conversiewaarde de maandtabel meer heeft dan de dagrijen van dezelfde maand. */
  bedrag: number;
  /** De oudste synchronisatiedatum van die dagrijen ("JJJJ-MM-DD"). */
  sinds: string | null;
}

export interface LopendeMaandInvoer {
  /** De focusmaand ("2026-11"). */
  focusMaand: string;
  /** De analysedatum ("2026-12-19"); die dag zelf telt niet mee. */
  vandaag: string;
  /** De dagen van het account (accountDagenUitCampagnes): date, cost, conversions, conversions_value (de focusmaand en de dagen erna). */
  dagen: readonly Rij[];
  /** De eigen wijzigingen (recente-wijzigingen.ts, zonder Auto-Apply). */
  wijzigingen: readonly EigenWijziging[];
  valuta: string | null;
  /** Is de conversiewaarde te lezen (geen rode meting, geen verborgen waarde)? Anders geen ROAS. */
  toonWaarde: boolean;
  /**
   * google_dag_stand.tot van ads_campaign_daily: tot en met deze dag zijn de dagrijen bijgewerkt. Dan loopt de lopende
   * maand tot min(gisteren, tot) en is een dag zonder rij een dag zonder kosten. Weggelaten: tot de laatste dag met een rij.
   */
  dagStandTot?: string | null;
  /** De focusmaand uit de maandtabel (ads_campaign_monthly). Weggelaten: uit de dagrijen. */
  focusMaandTotaal?: { kosten: number; conversies: number; waarde: number } | null;
  /** Het account per dag een jaar eerder (accountDagenUitCampagnes), voor dezelfde dagen van vorig jaar. */
  dagenVorigJaar?: readonly Rij[] | null;
  /** De verkopen (verkoopTeller op ads_conversion_action_monthly) in de focusmaand en in de lopende maand tot nu. */
  verkopen?: { focus: { aantal: number; waarde: number }; lopend: { aantal: number; waarde: number } } | null;
  /** Komen de verkopen via een import die later binnenkomt (batchImport, of syncGroei)? Dan geen verkopen per dag. */
  verkopenVoorlopig?: boolean;
  /** Per campagne (kleine letters) de conversies in de focusmaand (maandtabel). Weggelaten: elke pauze staat in de kop. */
  conversiesPerCampagne?: ReadonlyMap<string, number> | null;
  /** De groei van de focusmaand na de oudste dagrij (syncGroei). */
  syncGroei?: SyncGroei | null;
}

export interface LopendeMaand {
  /** Eén regel voor bovenaan (de klantversie), of null zonder lopende maand. */
  kop: string | null;
  /** De sectie "## December t/m 18 (de lopende maand)", of "" zonder lopende maand. */
  sectie: string;
  /** Twee of meer dagen zonder kosten aan het eind (metStilstand, de kansen). */
  stilstand?: { sinds: string; dagen: number; tot: string; kostenPerDag: number | null } | null;
}

const s = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0; };
const komma = (x: number, d: number) => x.toFixed(d).replace(".", ",");
const dagTekst = (iso: string, metJaar = false) => `${Number(iso.slice(8, 10))} ${MAANDNAMEN[Number(iso.slice(5, 7)) - 1]}${metJaar ? ` ${iso.slice(0, 4)}` : ""}`;
const groot = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const dagenInMaand = (jm: string) => new Date(Date.UTC(Number(jm.slice(0, 4)), Number(jm.slice(5, 7)), 0)).getUTCDate();
const eersteNa = (jm: string) => new Date(Date.UTC(Number(jm.slice(0, 4)), Number(jm.slice(5, 7)), 1)).toISOString().slice(0, 10);
/** Dezelfde dag een jaar eerder; null voor 29 februari. */
const jaarEerder = (iso: string) => (iso.slice(5) === "02-29" ? null : `${Number(iso.slice(0, 4)) - 1}${iso.slice(4, 10)}`);

interface Som { dagen: number; kosten: number; conversies: number; waarde: number }
const som = (rijen: readonly Rij[]): Som => ({
  dagen: rijen.length,
  kosten: rijen.reduce((a, r) => a + n(r.cost), 0),
  conversies: rijen.reduce((a, r) => a + n(r.conversions), 0),
  waarde: rijen.reduce((a, r) => a + n(r.conversions_value), 0),
});

/**
 * Kwam er na de oudste dagrij van de focusmaand nog waarde bij? De dagrijen worden per nacht alleen voor de laatste weken
 * ververst (een naloop), de maandtabel elke nacht helemaal: is de maandwaarde meer dan SYNC_GROEI_MIN_AANDEEL procent hoger
 * dan de som van de dagrijen, en zijn die niet allemaal tegelijk gesynct, dan kwam er na de oudste dagrij nog verkoop
 * binnen (een import). Null zonder signaal of zonder synchronisatietijden. Zuiver.
 */
export function syncGroei(opts: { focusMaand: string; maandWaarde: number; dagRijen: readonly Rij[] }): SyncGroei | null {
  const rijen = opts.dagRijen.filter((r) => s(r.date).slice(0, 7) === opts.focusMaand);
  if (rijen.length === 0 || !(opts.maandWaarde > 0)) return null;
  const bedrag = opts.maandWaarde - rijen.reduce((a, r) => a + n(r.conversions_value), 0);
  if (!(bedrag > (opts.maandWaarde * SYNC_GROEI_MIN_AANDEEL) / 100)) return null;
  const tijden = rijen.map((r) => s(r.synced_at).slice(0, 10)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  // Alle dagrijen tegelijk met de laatste sync: dan is het verschil geen naloop maar een verschil tussen de tabellen.
  if (tijden.length === 0 || tijden[0] === tijden[tijden.length - 1]) return null;
  return { bedrag, sinds: tijden[0] };
}

/** Het blok over de lopende maand (zie de kop). Leeg zonder dagen na de focusmaand. */
export function lopendeMaandBlok(inv: LopendeMaandInvoer): LopendeMaand {
  const focusEind = `${inv.focusMaand}-31`;
  const datum = (r: Rij) => s(r.date).slice(0, 10);
  const perDatum = new Map<string, Rij>();
  for (const r of inv.dagen) if (/^\d{4}-\d{2}-\d{2}$/.test(datum(r))) perDatum.set(datum(r), r);
  const alle = [...perDatum.values()].sort((a, b) => datum(a).localeCompare(datum(b)));
  const focus = alle.filter((r) => datum(r).slice(0, 7) === inv.focusMaand);
  const naFocus = alle.filter((r) => datum(r) > focusEind && datum(r) < inv.vandaag);
  const gisteren = addDays(inv.vandaag, -1);
  const tot = inv.dagStandTot && /^\d{4}-\d{2}-\d{2}$/.test(inv.dagStandTot) ? inv.dagStandTot.slice(0, 10) : null;
  // Tot min(gisteren, dagstand); zonder dagstand tot de laatste dag met een rij (dan is een ontbrekende dag niet te lezen).
  const eind = tot ? (tot < gisteren ? tot : gisteren) : (naFocus.length > 0 ? datum(naFocus[naFocus.length - 1]) : null);
  const eerste = eersteNa(inv.focusMaand);
  if (!eind || eind < eerste || (naFocus.length === 0 && focus.length === 0)) return { kop: null, sectie: "" };
  const reeks: Rij[] = [];
  for (let d = eerste; d <= eind; d = addDays(d, 1)) reeks.push(perDatum.get(d) ?? { date: d, cost: 0, conversions: 0, conversions_value: 0 });

  // Stilstand: dagen zonder kosten aan het eind, en daarvoor wel uitgaven (in de lopende maand of in de focusmaand).
  let staart = 0;
  for (let i = reeks.length - 1; i >= 0 && n(reeks[i].cost) <= 0.005; i--) staart += 1;
  const eerderUitgaven = reeks.slice(0, reeks.length - staart).some((r) => n(r.cost) > 0) || focus.some((r) => n(r.cost) > 0);
  // Review ronde 12: langer dan het langste gat van de focusmaand (advertentieschema, feestdagen), of minstens een week.
  const stil = eerderUitgaven && staart >= STILSTAND_MIN_DAGEN && (staart > langsteNulGat(inv.focusMaand, perDatum) || staart >= STILSTAND_ALTIJD_DAGEN);
  const actief = stil ? reeks.slice(0, reeks.length - staart) : reeks;
  // Een halve laatste dag (de stop midden op de dag, of gisteren nog niet af): niet in het gemiddelde.
  let halve: Rij | null = null;
  if (actief.length >= 3) {
    const laatste = actief[actief.length - 1];
    const gem = som(actief.slice(0, -1)).kosten / (actief.length - 1);
    if (n(laatste.cost) > 0 && n(laatste.cost) < MIN_KOSTEN_AANDEEL_NULDAG * gem) halve = laatste;
  }
  const basis = halve ? actief.slice(0, -1) : actief;
  const l = som(basis);

  const bedrag = (x: number) => formatBedrag(x, inv.valuta, { decimalen: x >= 100 ? 0 : 2 });
  const focusNaam = maandTekst(inv.focusMaand);
  const kort = MAANDNAMEN[Number(inv.focusMaand.slice(5, 7)) - 1];
  const label = `${groot(MAANDNAMEN[Number(eind.slice(5, 7)) - 1])} t/m ${Number(eind.slice(8, 10))}`;

  // De focusmaand: uit de maandtabel, anders uit de dagrijen.
  const ft = inv.focusMaandTotaal && inv.focusMaandTotaal.kosten > 0 ? inv.focusMaandTotaal : null;
  const fs = som(focus);
  const fDagen = ft ? dagenInMaand(inv.focusMaand) : fs.dagen;
  const f = ft ? { dagen: fDagen, kosten: ft.kosten, conversies: ft.conversies, waarde: ft.waarde } : fs;
  const perDag = (x: Som, k: "kosten" | "conversies") => (x.dagen > 0 ? x[k] / x.dagen : 0);
  const fConv = perDag(f, "conversies"), fKost = perDag(f, "kosten");
  const roasL = inv.toonWaarde && l.kosten > 0 && l.waarde > 0 ? l.waarde / l.kosten : null;
  const roasF = inv.toonWaarde && f.kosten > 0 && f.waarde > 0 ? f.waarde / f.kosten : null;

  // Dezelfde dagen van vorig jaar (de dagen van het gemiddelde).
  const vjPer = new Map<string, Rij>();
  for (const r of inv.dagenVorigJaar ?? []) if (/^\d{4}-\d{2}-\d{2}$/.test(datum(r))) vjPer.set(datum(r), r);
  const vjDagen = basis.map((r) => jaarEerder(datum(r))).filter((d): d is string => d !== null);
  const vj = inv.dagenVorigJaar && vjDagen.length === basis.length && basis.length > 0
    ? som(vjDagen.map((d) => vjPer.get(d) ?? { date: d, cost: 0, conversions: 0, conversions_value: 0 })) : null;
  const vjJaar = String(Number(eind.slice(0, 4)) - 1);
  const vjBruikbaar = vj !== null && vj.kosten > 0;
  const roasVj = vjBruikbaar && inv.toonWaarde && vj!.waarde > 0 ? vj!.waarde / vj!.kosten : null;

  // Verkopen per dag als de kolom Conversies meer telt dan verkopen.
  const gemengd = !!inv.verkopen && f.conversies > 0 && (inv.verkopen.focus.aantal / f.conversies) * 100 < VERKOPEN_MIN_AANDEEL_KOLOM;
  const verkopenPerDag = gemengd && !inv.verkopenVoorlopig && inv.verkopen && actief.length > 0 && fDagen > 0
    ? { lopend: inv.verkopen.lopend.aantal / actief.length, focus: inv.verkopen.focus.aantal / fDagen } : null;
  // Zonder vergelijking per dag op de kolom: bij gemengd alleen naast de focusmaand, met wat de kolom telt.
  const convVj = vjBruikbaar && !gemengd ? vj!.conversies / vj!.dagen : null;

  // Dagen zonder conversies, alleen waar dat een signaal is: de focusmaand EN de dagen met conversies in de lopende maand
  // lopen allebei op minstens MIN_CONVERSIES_PER_DAG_NULDAG per dag. Naspeling 19 december 2026: met de maandtabel (net boven
  // de grens) kwamen twee nuldagen in de kop van een account dat in december op de helft liep (dan is een nuldag gewoon). De
  // dagen MET conversies, niet het gemiddelde: een meetbreuk midden in de maand trekt het gemiddelde omlaag en mag zichzelf
  // niet wegpoetsen.
  const metConversie = basis.filter((r) => n(r.conversions) > 0);
  // Geen enkele dag met conversies (de meting viel op de 1e weg): dan telt de focusmaand alleen.
  const lConvMet = metConversie.length > 0 ? som(metConversie).conversies / metConversie.length : Number.POSITIVE_INFINITY;
  const nuldagen = f.dagen > 0 && fConv >= MIN_CONVERSIES_PER_DAG_NULDAG && lConvMet >= MIN_CONVERSIES_PER_DAG_NULDAG
    ? basis.filter((r) => n(r.conversions) === 0 && n(r.cost) >= MIN_KOSTEN_AANDEEL_NULDAG * fKost)
    : [];

  // De eigen wijzigingen sinds de focusmaand: pauzes, heractivaties en doelen bij naam; budgetten als aantal.
  const sinds = inv.wijzigingen.filter((w) => w.datum > focusEind && w.datum < inv.vandaag);
  const bijNaam = sinds.filter((w) => w.soort === "gepauzeerd" || w.soort === "geactiveerd" || w.soort === "doel_omhoog" || w.soort === "doel_omlaag")
    .sort((a, b) => Number(b.soort === "gepauzeerd") - Number(a.soort === "gepauzeerd") || b.datum.localeCompare(a.datum));
  const budgetten = sinds.filter((w) => w.soort === "budget_omhoog" || w.soort === "budget_omlaag").length;
  const wijzigingZin = (w: EigenWijziging) => `${dagTekst(w.datum)}: ${w.soort === "gepauzeerd" ? "gepauzeerd" : w.soort === "geactiveerd" ? "aangezet" : wijzigingTekst(w)} in "${w.campagne}"`;
  // Een pauze naast de daling alleen bij gewicht: een campagne zonder conversies verklaart geen conversiedaling.
  const zwaar = (w: EigenWijziging) => {
    if (!inv.conversiesPerCampagne || !(f.conversies > 0)) return true;
    return ((inv.conversiesPerCampagne.get(w.campagne.trim().toLowerCase()) ?? 0) / f.conversies) * 100 >= PAUZE_MIN_AANDEEL;
  };

  const stilstand = stil ? { sinds: datum(reeks[reeks.length - staart]), dagen: staart, tot: eind, kostenPerDag: basis.length > 0 ? l.kosten / basis.length : null } : null;
  const vjTekst = (x: string) => `dezelfde dagen van ${vjJaar}: ${x}`;
  const vergelijking = basis.length === 0 ? [] : [
    `kosten ${bedrag(perDag(l, "kosten"))} per dag (${kort}: ${bedrag(fKost)}${vjBruikbaar ? `; ${vjTekst(bedrag(vj!.kosten / vj!.dagen))}` : ""})`,
    verkopenPerDag
      ? `verkopen ${komma(verkopenPerDag.lopend, 1)} per dag (${kort}: ${komma(verkopenPerDag.focus, 1)})`
      : `conversies ${komma(perDag(l, "conversies"), 1)} per dag (${kort}: ${komma(fConv, 1)}${convVj !== null ? `; ${vjTekst(komma(convVj, 1))}` : ""})`,
    ...(roasL !== null && roasF !== null ? [`ROAS ${komma(roasL, 2)} (${kort}: ${komma(roasF, 2)}${roasVj !== null ? `; ${vjTekst(komma(roasVj, 2))}` : ""})`] : []),
  ];
  const groeiZin = inv.syncGroei && inv.syncGroei.bedrag > 0
    ? `${inv.syncGroei.sinds ? `sinds ${dagTekst(inv.syncGroei.sinds)} ` : ""}kwam er voor ${kort} nog ${bedrag(inv.syncGroei.bedrag)} aan waarde bij`
    : null;
  const sectie = [
    `## ${label} (de lopende maand)`, "",
    ...(vergelijking.length > 0 ? [`- Per dag, ${dagTekst(datum(basis[0]))} t/m ${dagTekst(datum(basis[basis.length - 1]), true)}: ${vergelijking.join("; ")}.`] : []),
    ...(stilstand ? [`- Geen uitgaven sinds ${dagTekst(stilstand.sinds)}: ${stilstand.dagen} dagen op rij zonder kosten, t/m ${dagTekst(eind, true)}${stilstand.kostenPerDag !== null ? `; daarvoor ${bedrag(stilstand.kostenPerDag)} per dag` : ""}. Kijk vandaag de betaling, het accountbudget, de accountstatus en de status van de campagnes na; tot de oorzaak bekend is, geen budget- of biedwijziging.`] : []),
    ...(halve ? [`- ${groot(dagTekst(datum(halve)))} telt niet mee in het gemiddelde: een halve dag (${bedrag(n(halve.cost))} kosten).`] : []),
    ...(verkopenPerDag ? [`- De kolom Conversies telt ook andere acties dan verkopen; daarom staan hier de verkopen (uit de conversieacties per maand, over de ${actief.length} dagen met uitgaven).`]
      : gemengd ? [`- De kolom Conversies telt leads en verkopen samen${inv.verkopenVoorlopig ? ", en de verkopen komen via een import die later binnenkomt: over verkopen zegt deze maand nog niets" : ""}.`] : []),
    ...(nuldagen.length > 0 ? [`- Dagen zonder conversies, met kosten: ${nuldagen.slice(0, MAX_GENOEMD).map((r) => `${dagTekst(datum(r))} (${bedrag(n(r.cost))})`).join(", ")}${nuldagen.length > MAX_GENOEMD ? ` en ${nuldagen.length - MAX_GENOEMD} meer` : ""}. Controleer de meting van die dag voordat er iets wordt bijgestuurd.`] : []),
    ...(groeiZin ? [`- ${groot(focusNaam)} is nog voorlopig: ${groeiZin} (de maandcijfers tegen de oudere dagcijfers). Lees de cijfers van heel ${focusNaam} als voorlopig.`] : []),
    ...(bijNaam.length > 0 || budgetten > 0 ? [`- Eigen wijzigingen sinds ${kort}: ${[...bijNaam.slice(0, MAX_GENOEMD).map(wijzigingZin), ...(budgetten > 0 ? [`${budgetten} budgetwijziging${budgetten === 1 ? "" : "en"}`] : [])].join("; ")}.`] : []),
    `- Een tussenstand: de analyse hieronder gaat over ${focusNaam}; de lopende maand is nog niet af${inv.toonWaarde ? "" : ", en de conversiewaarde staat hier bewust niet (zie de meting)"}.`,
  ].join("\n");

  // De kop: eerst wat bijsturing vraagt (een stilstand, een pauze met gewicht, een nuldag), dan het niveau (vorig jaar
  // eerst), dan een doelwijziging en of de focusmaand nog voorlopig is.
  const niveau: string[] = [];
  if (basis.length > 0) {
    if (roasL !== null && roasVj !== null) niveau.push(`ROAS ${komma(roasL, 2)} tegen ${komma(roasVj, 2)} op dezelfde dagen van ${vjJaar}${roasF !== null ? ` (${kort}: ${komma(roasF, 2)})` : ""}`);
    else if (roasL !== null && roasF !== null) niveau.push(`ROAS ${komma(roasL, 2)} tegen ${komma(roasF, 2)} in ${kort}`);
    if (verkopenPerDag) niveau.push(`${komma(verkopenPerDag.lopend, 1)} verkopen per dag tegen ${komma(verkopenPerDag.focus, 1)} in ${kort}`);
    if (niveau.length === 0) {
      niveau.push(convVj !== null
        ? `${komma(perDag(l, "conversies"), 1)} conversies per dag tegen ${komma(convVj, 1)} op dezelfde dagen van ${vjJaar} (${kort}: ${komma(fConv, 1)})`
        : `${komma(perDag(l, "conversies"), 1)} conversies per dag tegen ${komma(fConv, 1)} in ${kort}${gemengd ? " (leads en verkopen samen)" : ""}`);
    }
  }
  const kopDelen = [
    ...(stilstand ? [`geen uitgaven sinds ${dagTekst(stilstand.sinds)} (${stilstand.dagen} dagen)`] : []),
    ...bijNaam.filter((w) => w.soort === "gepauzeerd" && zwaar(w)).slice(0, 1).map((w) => `"${w.campagne}" is op ${dagTekst(w.datum)} gepauzeerd`),
    ...(nuldagen.length > 0 ? [`${nuldagen.slice(0, 2).map((r) => dagTekst(datum(r))).join(" en ")} zonder conversies`] : []),
    ...niveau,
    ...bijNaam.filter((w) => w.soort === "doel_omhoog" || w.soort === "doel_omlaag").slice(0, 1).map((w) => `${wijzigingTekst(w)} op ${dagTekst(w.datum)}`),
    ...(groeiZin ? [`${kort} is nog voorlopig: ${groeiZin}`] : []),
  ];
  return { kop: `${label}: ${kopDelen.join("; ")}.`, sectie, stilstand };
}

/**
 * De verkopen (verkoopTeller: een verkoopcategorie met echte waarde) uit ads_conversion_action_monthly, in de focusmaand en
 * in de maand erna (de lopende maand tot nu). Null zonder rijen. Zuiver; werk lineair in de rijen die de route al leest.
 */
export function verkopenUit(opts: { focusMaand: string; acties: readonly Rij[] | null | undefined; actieMaanden: readonly Rij[] | null | undefined }): LopendeMaandInvoer["verkopen"] {
  if (!opts.actieMaanden || opts.actieMaanden.length === 0) return null;
  const isVerkoop = verkoopTeller(opts.acties);
  const lopendeMaand = eersteNa(opts.focusMaand).slice(0, 7);
  const leeg = () => ({ aantal: 0, waarde: 0 });
  const uit = { focus: leeg(), lopend: leeg() };
  for (const r of opts.actieMaanden) {
    const m = s(r.month).slice(0, 7);
    const doel = m === opts.focusMaand ? uit.focus : m === lopendeMaand ? uit.lopend : null;
    if (!doel || !isVerkoop(r)) continue;
    doel.aantal += n(r.conversions); doel.waarde += n(r.conversions_value);
  }
  return uit;
}

/** Een budget- of biedactie (bijsturing, of een ingreep op budget, bod of doel). */
const BUDGET_OF_BOD = /\bbudget\w*|\bbod\b|\bbiedingen\b|\bbied\w*|\bt(?:roas|cpa)\b|\bdoel-?(?:roas|cpa)\b|\b(?:roas|cpa)-?doel\b|\bprioriteit\b/i;

/**
 * De stilstand in de actiekeuze (jury 19 december 2026): de stilstand wordt actie 1 (nagaan waarom het account niets
 * uitgeeft), en elke budget- en biedactie staat op "niet nu" tot de oorzaak bekend is. Past het daarna niet meer in
 * MAX_ACTIES, dan valt de laatste rij weg (met een regel in het lot). Zonder stilstand: dezelfde keuze. Zuiver.
 */
export function metStilstand(keuze: ActieKeuze, lm: LopendeMaand | null | undefined, opts: { valuta?: string | null } = {}): ActieKeuze {
  const st = lm?.stilstand;
  if (!st) return keuze;
  const dag = dagTekst(st.sinds, true);
  const daarvoor = st.kostenPerDag !== null ? `, daarvoor ${formatBedrag(st.kostenPerDag, opts.valuta ?? null, { decimalen: st.kostenPerDag >= 100 ? 0 : 2 })} per dag` : "";
  const eerst: Actierij = {
    campagne: STILSTAND_OBJECT,
    ingreep: `Nagaan waarom het account sinds ${dag} niets uitgeeft: betaling, accountbudget, accountstatus en de status van de campagnes`,
    waarom: `Geen uitgaven sinds ${dag} (${st.dagen} dagen op rij zonder kosten${daarvoor})`,
    verwachtEffect: "De campagnes draaien weer, of de stop staat vast als keuze van de klant",
    risico: "Geen: nakijken verandert niets aan het account",
    wanneer: "nu", wie: WIE_MET_KLANT, bron: "lopende maand", laag: "meting",
    waaromNuZo: `Gemeten: ${st.dagen} dagen zonder kosten aan het eind van de lopende maand, t/m ${dagTekst(st.tot, true)}`,
    conflicten: [], bijSucces: "De uitgaven lopen weer, of de klant bevestigt de stop", bijMislukking: "Met de klant de betaling, het accountbudget en de accountstatus nalopen",
  };
  const lot = [...keuze.lot];
  const rest = keuze.rijen.map((r) => {
    if (r.laag !== "bijsturing" && !BUDGET_OF_BOD.test(r.ingreep)) return r;
    lot.push(`"${r.ingreep.slice(0, 80)}" (${r.campagne}): niet nu, het account geeft sinds ${dag} niets uit`);
    return { ...r, wanneer: `niet nu: eerst de stilstand sinds ${dag} oplossen` };
  });
  // Review ronde 12: past het niet, dan valt eerst de laatste rij zonder bescherming (de bescherming van kiesActies), en de
  // verwijzingen "actie N" in wanneer en de conflicten schuiven mee (de stilstand staat vooraan). Een verwijzing naar een rij
  // die wegviel, gaat eruit (het conflict, of dat deel van wanneer).
  const over = [...rest];
  while (over.length + 1 > MAX_ACTIES) {
    let i = over.length - 1;
    while (i >= 0 && over[i].beschermd) i--;
    if (i < 0) i = over.length - 1;
    const [weg] = over.splice(i, 1);
    lot.push(`"${weg.ingreep.slice(0, 80)}" (${weg.campagne}): niet opgenomen, de stilstand gaat voor (al ${MAX_ACTIES} acties)`);
  }
  const nummer = new Map<number, number>();
  over.forEach((r) => nummer.set(rest.indexOf(r) + 1, over.indexOf(r) + 2));
  const rijen = [eerst, ...over.map((r) => ({
    ...r,
    wanneer: r.wanneer.split("; ").map((deel) => hernummerActies(deel, nummer)).filter((d): d is string => d !== null).join("; ") || "nu",
    conflicten: r.conflicten.map((c) => hernummerActies(c, nummer)).filter((c): c is string => c !== null),
  }))];
  lot.push(`stilstand sinds ${dag}: toegevoegd als actie 1`);
  return { ...keuze, rijen, lot };
}

/**
 * "actie 3", "actie 1 en 2", "acties 1, 2 en 4" met de nieuwe nummers uit `nummer`; null als een genoemde actie er niet meer
 * staat. Zuiver.
 */
export function hernummerActies(tekst: string, nummer: ReadonlyMap<number, number>): string | null {
  let weg = false;
  const uit = tekst.replace(/\b(acties?)\s+(\d+(?:(?:,\s*|\s+en\s+)\d+)*)\b/gi, (_m, woord: string, lijst: string) =>
    `${woord} ${lijst.replace(/\d+/g, (d) => { const nu = nummer.get(Number(d)); if (nu === undefined) { weg = true; return d; } return String(nu); })}`);
  return weg ? null : uit;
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
