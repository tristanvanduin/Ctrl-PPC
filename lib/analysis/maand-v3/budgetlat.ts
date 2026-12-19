// De LAT VOOR BUDGET van de maandanalyse (beslisbomen pakket 2, 10 december 2026).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De budgetdiagnose (A-13) noemde een campagne een kans zodra ze in de focusmaand 20% op budget verloor, tien conversies
// had en een CPA onder die van het account. Drie dingen klopten niet met de antwoorden van de eigenaar:
//   - één maand vertekent (van de 14 campagnes met 20% budgetverlies in november had maar 4 dat ook in september en
//     oktober), en extra budget bij veel verlies door rang koopt dure veilingen (vraag 10);
//   - de account-CPA als lat zegt alleen of een campagne beter is dan de rest, en bij één campagne altijd "goed genoeg"
//     (vraag 11: eerst het doel van de klant, dan het doel in het account, dan de band met 20% marge, anders een vraag);
//   - "kost geld, levert niets op" had vier latten (0,5x, 1,5x, 2x de CPA en 50 euro); bij 0,5x is nul conversies in 61%
//     van de gevallen gewoon toeval (vraag 5: één lat, 3x de referentie-CPA bij nul conversies).
//
// Wat hier staat, elk met zijn herkomst in drempels.ts (HERKOMST):
//   referentieCpa      vraag 5: het doel van de klant, anders de gemeten CPA van het account over drie maanden; nooit de band
//   bewijsPost         vraag 5: de bewijslat per soort post (zoekpartners en Display vanaf 5% van de campagne, remarketing
//                      over minstens 2 maanden)
//   latVoor            vraag 11 (B): de lat voor opschalen, op volgorde, met de bron en zo nodig een vraag
//   verlieslatend      vraag 11 (B): omzet onder de kosten bij een goede waardemeting, ook binnen de band
//   opschaalKans       vraag 10: doel gehaald EN ruimte (budgetverlies over drie maanden, weinig rangverlies, genoeg data)
//   budgetstap, stapRisico, volgendeStap   vraag 12 en specialist 8d: hooguit 20% per stap, 1,5 tot 2 weken ertussen;
//                      meer mag, met de melding dat het een leerfase kan geven
//   herverdeling       vraag 15 (zonder letter; het criterium van de eigenaar): waar het geld vandaan komt en wie het
//                      eerst krijgt: waar budget het meest toevoegt (budgetverlies, conversies, ruimte onder de lat)
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__budgetlat_test.ts.

import { maandPlus } from "@/lib/eval/cijfercontrole";
import type { Afspraak } from "@/lib/memory/klantfeiten";
import { bewijsZonderOpbrengst, type BewijsToets } from "@/lib/signals/toeval";
import { DREMPELS } from "./drempels";
import { BASIS_DOEL, type BladFeit, type FeitenBlad } from "./feitenblad";

// ── De referentie-CPA (vraag 5) ─────────────────────────────────────────────

export interface ReferentieCpa {
  waarde: number;
  /** "klant": het doel van de klant; "gemeten": de CPA van het account over drie maanden t/m de focusmaand. */
  bron: "klant" | "gemeten";
  feit: BladFeit;
}

/**
 * Eigenaar, vraag 5 (10 dec 2026), B: de referentie is het doel van de klant (BASIS_DOEL), anders de gemeten CPA van het
 * account, nooit de afgeleide band. Uitvoering: "gemeten" is de CPA over de drie maanden t/m de focusmaand (de som op het
 * blad; eigen afleiding: hetzelfde venster als de lens van vraag 1, lensMinMaanden), anders die van de focusmaand.
 */
export function referentieCpa(blad: FeitenBlad): ReferentieCpa | null {
  const doel = blad.feiten.find((f) => f.niveau === "account" && f.basis === BASIS_DOEL && f.metriek === "cpa" && f.relatie === "waarde");
  if (doel && doel.waarde > 0) return { waarde: doel.waarde, bron: "klant", feit: doel };
  const drie = `${maandPlus(blad.focusMaand, -(DREMPELS.lensMinMaanden - 1))}..${blad.focusMaand}`;
  const acc = (periode: string) => blad.feiten.find((f) => f.niveau === "account" && f.metriek === "cpa" && f.relatie === "waarde" && !f.basis && f.periode === periode);
  const gemeten = acc(drie) ?? acc(blad.focusMaand);
  return gemeten && gemeten.waarde > 0 ? { waarde: gemeten.waarde, bron: "gemeten", feit: gemeten } : null;
}

// ── Bewijs per post (vraag 5) ───────────────────────────────────────────────

export type PostSoort = "campagne" | "zoekterm" | "zoekwoord" | "assetgroep" | "netwerk" | "remarketing";

export interface PostBewijs extends BewijsToets {
  /** Waarom er geen toets is (voorwaarde niet gehaald); leeg als de toets draaide. */
  reden?: string;
}

/**
 * Eigenaar, vraag 5 (10 dec 2026), keuze B: één lat overal (bewijsZonderOpbrengst, 3x de referentie-CPA bij nul
 * conversies), met twee voorwaarden per soort: zoekpartners en Display (`netwerk`) pas vanaf
 * DREMPELS.bewijsNetwerkMinAandeel van de kosten van hun campagne, en remarketing afschalen alleen over minstens
 * DREMPELS.bewijsRemarketingMinMaanden maanden. Is de telling van de conversies kapot (licht T rood), dan bewijst een
 * conversietelling niets: geen toets.
 */
export function bewijsPost(v: {
  soort: PostSoort; kosten: number; conversies: number; referentieCpa: number | null;
  tellingRood?: boolean; aandeelCampagneKosten?: number | null; maanden?: number | null;
}): PostBewijs {
  const geen = (reden: string): PostBewijs => ({ lambda: null, p: null, oordeel: "volgen", reden });
  if (v.tellingRood) return geen("de telling van de conversies is kapot: geen bewijs op conversies (vraag 1)");
  if (v.soort === "netwerk" && !((v.aandeelCampagneKosten ?? 0) >= DREMPELS.bewijsNetwerkMinAandeel)) {
    return geen(`zoekpartners en Display tellen pas vanaf ${DREMPELS.bewijsNetwerkMinAandeel}% van de kosten van de campagne (vraag 5)`);
  }
  if (v.soort === "remarketing" && !((v.maanden ?? 0) >= DREMPELS.bewijsRemarketingMinMaanden)) {
    return geen(`remarketing afschalen alleen op bewijs over minstens ${DREMPELS.bewijsRemarketingMinMaanden} maanden (vraag 5)`);
  }
  return bewijsZonderOpbrengst(v, DREMPELS.bewijsMaxKans);
}

// ── De lat voor opschalen (vraag 11) ────────────────────────────────────────

export interface Lat {
  soort: "cpa" | "roas";
  waarde: number;
  /** klant: het doel van de klant; account: het doel in de biedstrategie (met een vraag); band: de CPA-band min de marge. */
  bron: "klant" | "account" | "band";
  /** Bij bron account of band: de vraag of het klopt. */
  vraag?: string;
}

export const LAT_VRAAG = "Welk doel (kosten per verkoop of lead, of ROAS) of welke marge hoort bij dit account? Zonder doel of marge geeft Ctrl PPC geen opschaaladvies.";
export const LAT_VRAAG_LEADS = "Welk doel per lead (kosten per lead) hoort bij dit account? Zonder een doel per lead van de klant geeft Ctrl PPC geen opschaaladvies.";

/**
 * Eigenaar, vraag 11 (10 dec 2026), keuze B, op volgorde: (1) het doel van de klant; (2) het doel in de biedstrategie van
 * de campagne, gemarkeerd "doel in het account" met de vraag of het klopt; (3) de bovenkant van de afgeleide CPA-band min
 * DREMPELS.latBandMarge; (4) anders geen lat, maar de vraag naar doel of marge. Een leadaccount schaalt alleen op met een
 * doel per lead VAN DE KLANT. Een ROAS-lat telt alleen bij een groene waardemeting (vraag 1).
 */
export function latVoor(v: {
  klantCpa: number | null; klantRoas: number | null; biedCpa: number | null; biedRoas: number | null;
  bandBoven: number | null; waardeGroen: boolean; leads: boolean;
}): { lat: Lat | null; vraag?: string } {
  const pos = (x: number | null): x is number => x !== null && Number.isFinite(x) && x > 0;
  if (v.leads) return pos(v.klantCpa) ? { lat: { soort: "cpa", waarde: v.klantCpa, bron: "klant" } } : { lat: null, vraag: LAT_VRAAG_LEADS };
  if (pos(v.klantCpa)) return { lat: { soort: "cpa", waarde: v.klantCpa, bron: "klant" } };
  if (pos(v.klantRoas)) {
    if (v.waardeGroen) return { lat: { soort: "roas", waarde: v.klantRoas, bron: "klant" } };
    // De klant stuurt op ROAS, maar de waardemeting is niet groen: niet stil terugvallen op het doel in het account of de
    // band (een andere maat dan die van de klant), maar de vraag (review correctheid, punt 18; vraag 11, B).
    return { lat: null, vraag: "Het doel van de klant is een ROAS, maar de waardemeting is niet betrouwbaar: welk doel per conversie (kosten per verkoop) geldt tot de meetfix?" };
  }
  if (pos(v.biedCpa)) return { lat: { soort: "cpa", waarde: v.biedCpa, bron: "account", vraag: "Klopt het doel in de biedstrategie (doel in het account) als doel van de klant?" } };
  if (pos(v.biedRoas) && v.waardeGroen) return { lat: { soort: "roas", waarde: v.biedRoas, bron: "account", vraag: "Klopt het ROAS-doel in de biedstrategie (doel in het account) als doel van de klant?" } };
  if (pos(v.bandBoven)) {
    return { lat: { soort: "cpa", waarde: v.bandBoven * (1 - DREMPELS.latBandMarge), bron: "band", vraag: "De lat is afgeleid van de CPA-band (de bovenkant min 20%), geen doel van de klant: welk doel of welke marge geldt?" } };
  }
  return { lat: null, vraag: LAT_VRAAG };
}

/** Haalt de campagne de lat? CPA op of onder de lat, of ROAS op of boven de lat; null als het cijfer ontbreekt. */
export function haaltLat(lat: Lat, cijfer: { cpa: number | null; roas: number | null }): boolean | null {
  if (lat.soort === "cpa") return cijfer.cpa === null ? null : cijfer.cpa <= lat.waarde;
  return cijfer.roas === null ? null : cijfer.roas >= lat.waarde;
}

/**
 * Eigenaar, vraag 11 (10 dec 2026), B: is de waardemeting goed (licht W groen) en ligt de omzet onder de kosten, dan heet
 * dat verlieslatend, ook als de CPA in de band valt (kosten boven omzet is bij elke marge onder 100% verlies; eigen
 * afleiding). Null: de waardemeting is niet groen, dus niet te zeggen.
 */
export function verlieslatend(v: { kosten: number; omzet: number; waardeGroen: boolean }): boolean | null {
  if (!v.waardeGroen || !(v.kosten > 0)) return null;
  return v.omzet < v.kosten;
}

// ── Opschalen (vraag 10) ────────────────────────────────────────────────────

export interface OpschaalKans {
  uitkomst: "kans" | "signaal" | "geen";
  /** De voorwaarden die niet gehaald zijn (of waarom het een signaal is). */
  redenen: string[];
}

/**
 * Eigenaar, vraag 10 (10 dec 2026): alleen opschalen als het doel gehaald wordt EN er ruimte is. Uitvoering (getallen uit
 * voorstel B, te bevestigen): verlies door budget minstens DREMPELS.budgetverliesKans in de focusmaand EN gemiddeld over drie
 * maanden; verlies door rang onder DREMPELS.rangverliesMax en kleiner dan het budgetverlies; minstens
 * DREMPELS.opschaalMinConversies3m conversies over drie maanden en DREMPELS.budgetKansMinConversies in de focusmaand; de
 * lat van vraag 11 gehaald. DREMPELS.budgetverliesSignaal tot budgetverliesKans is alleen een signaal, net als een verlies
 * dat alleen in de focusmaand speelt.
 *
 * `budgetverlies`: procenten, de focusmaand eerst, dan de maanden ervoor (hooguit drie gebruikt).
 */
export function opschaalKans(v: {
  budgetverlies: readonly number[]; rangverlies: number | null; conversies3m: number | null; conversiesFocus: number | null;
  lat: Lat | null; cpa: number | null; roas: number | null;
}): OpschaalKans {
  const focus = v.budgetverlies[0];
  if (focus === undefined || !(focus >= DREMPELS.budgetverliesSignaal)) return { uitkomst: "geen", redenen: ["geen noemenswaardig verlies door budget"] };
  if (focus < DREMPELS.budgetverliesKans) return { uitkomst: "signaal", redenen: [`verlies door budget tussen ${DREMPELS.budgetverliesSignaal} en ${DREMPELS.budgetverliesKans}%: alleen een signaal`] };
  const drie = v.budgetverlies.slice(0, 3);
  if (drie.length < 3) return { uitkomst: "signaal", redenen: ["geen drie maanden vertoningsaandeel: het budgetverlies is niet over drie maanden te bevestigen"] };
  const gem = drie.reduce((a, b) => a + b, 0) / drie.length;
  if (gem < DREMPELS.budgetverliesKans) return { uitkomst: "signaal", redenen: ["het budgetverlies speelt alleen in de focusmaand, niet gemiddeld over drie maanden"] };
  const redenen: string[] = [];
  if (v.rangverlies === null) redenen.push("verlies door rang onbekend");
  else if (v.rangverlies >= DREMPELS.rangverliesMax || v.rangverlies >= focus) redenen.push("veel verlies door rang: extra budget koopt dan dure veilingen");
  if (!((v.conversies3m ?? 0) >= DREMPELS.opschaalMinConversies3m)) redenen.push(`minder dan ${DREMPELS.opschaalMinConversies3m} conversies over drie maanden`);
  if (!((v.conversiesFocus ?? 0) >= DREMPELS.budgetKansMinConversies)) redenen.push(`minder dan ${DREMPELS.budgetKansMinConversies} conversies in de focusmaand`);
  if (!v.lat) redenen.push("geen lat: geen doel van de klant, geen doel in het account en geen CPA-band");
  else {
    const gehaald = haaltLat(v.lat, { cpa: v.cpa, roas: v.roas });
    if (gehaald === null) redenen.push("de kosten per conversie (of de ROAS) van de campagne zijn niet te berekenen");
    else if (!gehaald) redenen.push(v.lat.soort === "cpa" ? "de kosten per conversie liggen boven de lat" : "de ROAS ligt onder de lat");
  }
  return { uitkomst: redenen.length === 0 ? "kans" : "geen", redenen };
}

// ── De stapgrootte (vraag 12, specialist 8d) ────────────────────────────────

/** De zin over de leerfase bij een grote stap (specialist 8d; eigenaar, vraag 12). */
export const LEERFASE_BIJ_GROTE_STAP = "een stap van meer dan 20% kan een leerfase geven (Google toont dan niet altijd de status Learning)";

/**
 * Eigenaar, vraag 12 (10 dec 2026), en specialist 8d: hooguit DREMPELS.budgetWijzigingMin procent per stap. Geeft de
 * tussenstappen van `huidig` naar `gewenst` (omhoog of omlaag, afgerond op centen; de laatste is `gewenst`) en de
 * wachttijd ertussen. Geldt voor budget én doel (uitvoering, te bevestigen).
 */
export function budgetstap(huidig: number, gewenst: number): { stappen: number[]; wachtDagen: number; minDagen: number; melding: string } {
  const stappen: number[] = [];
  const f = 1 + (gewenst >= huidig ? 1 : -1) * DREMPELS.budgetWijzigingMin / 100;
  let x = huidig;
  if (huidig > 0 && gewenst > 0) {
    while (gewenst >= huidig ? x * f < gewenst : x * f > gewenst) {
      x = Math.round(x * f * 100) / 100;
      stappen.push(x);
      if (stappen.length > 50) break;
    }
  }
  stappen.push(gewenst);
  return {
    stappen, wachtDagen: DREMPELS.stapWachtDagenVeilig, minDagen: DREMPELS.stapWachtDagenMin,
    melding: `In stappen van hooguit ${DREMPELS.budgetWijzigingMin}%, met ${DREMPELS.stapWachtDagenVeilig} dagen (op zijn vroegst ${DREMPELS.stapWachtDagenMin}) tussen de stappen. In één keer mag ook: ${LEERFASE_BIJ_GROTE_STAP}.`,
  };
}

/** Een stap groter dan DREMPELS.budgetWijzigingMin procent: de risicozin; anders null (vraag 12: meer mag, met melding). */
export function stapRisico(huidig: number, nieuw: number): string | null {
  if (!(huidig > 0)) return null;
  return (Math.abs(nieuw - huidig) / huidig) * 100 > DREMPELS.budgetWijzigingMin ? LEERFASE_BIJ_GROTE_STAP : null;
}

const plusDagen = (datum: string, n: number) => new Date(Date.parse(`${datum}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Na een budget- of doelwijziging op `datum`: de volgende stap mag vanaf datum + DREMPELS.stapWachtDagenMin (1,5 week,
 * binnen de richtlijn van de eigenaar) en is ruim veilig vanaf datum + DREMPELS.stapWachtDagenVeilig (2 weken). Specialist
 * 8d; eigenaar, vraag 12: "max 20% per 1,5-2 weken" is een richtlijn, geen risico (review beslisbomen, punt 13).
 */
export function volgendeStap(datum: string, vandaag: string): { veiligVanaf: string; richtlijnVanaf: string; stand: "nog_niet" | "binnen_richtlijn" | "veilig" } {
  const veiligVanaf = plusDagen(datum, DREMPELS.stapWachtDagenVeilig);
  const richtlijnVanaf = plusDagen(datum, DREMPELS.stapWachtDagenMin);
  return { veiligVanaf, richtlijnVanaf, stand: vandaag >= veiligVanaf ? "veilig" : vandaag >= richtlijnVanaf ? "binnen_richtlijn" : "nog_niet" };
}

/**
 * Het percentage van een budget- of doelstap in een handeling van het model ("verhoog het budget met 50%", "budget van
 * 100 naar 180"); null als er geen stap in staat. Voor stapRisico op de acties van het model (review beslisbomen, punt 14).
 */
export function stapUitTekst(tekst: string): number | null {
  if (!/(?:budget\w*|\bdoel-?(?:cpa|roas)|\bcpa-?doel|\broas-?doel|\btarget\s+(?:cpa|roas))\b/i.test(tekst)) return null;
  const pct = /(?:met|by|\+|-)\s*(\d+(?:[.,]\d+)?)\s*%/i.exec(tekst);
  if (pct) return Number(pct[1].replace(",", "."));
  // Ook met een valutateken ("van AU$40 naar AU$60"): dat las als geen stap, zodat een stap van 50% geen leerfasezin kreeg.
  const van = new RegExp(String.raw`\bvan\s+${VALUTA}?(\d+(?:[.,]\d+)?)\s+(?:naar|tot)\s+${VALUTA}?(\d+(?:[.,]\d+)?)`, "i").exec(tekst);
  if (van) {
    const a = Number(van[1].replace(",", ".")), b = Number(van[2].replace(",", "."));
    return a > 0 ? Math.abs(b - a) / a * 100 : null;
  }
  return null;
}

/** Een valutateken vóór een bedrag ("€ ", "US$", "AU$", "£"), niet gevangen. */
const VALUTA = String.raw`(?:(?:[A-Z]{1,3})?\$\s?|€\s?|£\s?)`;

/** Een budget OMHOOG in een actietekst: "verhoog het dagbudget", "budget ... verhogen", "meer budget", "opschalen". */
export const BUDGET_OMHOOG = /\b(?:verhoog|verhogen|ophogen|verdubbel\w*)\s+(?:\w+\s+){0,4}(?:dag)?budget\w*|\b(?:dag)?budget\w*\b[^.;]{0,60}?\b(?:verhogen|verhoogd|ophogen|omhoog|verdubbelen)\b|\bmeer\s+budget\b|\bopschal(?:en|t)\b|\bschaal\s+\w*\s*op\b/i;
/** Een budget OMLAAG in dezelfde tekst ("verlaag", "terugbrengen"): dan is het geen verhoging, ook als "opschalen" erin staat. */
const BUDGET_OMLAAG = /\bverlag\w*|\bverlaag\w*|\bterug(?:brengen|zetten|draaien)\b|\bafschal\w*|\bhalveer\w*/i;
/**
 * Verhoogt deze tekst een budget (en verlaagt hij het niet)? Alleen de handeling telt, niet de reden ("... om het verlies door
 * budget terug te dringen"). Zuiver.
 */
export const verhoogtBudget = (t: string): boolean => {
  const handeling = t.split(/\s(?:om|zodat|omdat|want|ter|aangezien)\s/i)[0];
  return BUDGET_OMHOOG.test(handeling) && !BUDGET_OMLAAG.test(handeling);
};

const nlBedrag = (x: number) => x.toLocaleString("nl-NL", { minimumFractionDigits: 0, maximumFractionDigits: 2 });

/**
 * Jury maandrun 19 december 2026, verbeterpunt 2: een budgetbedrag van het model gaat door budgetstap(). Op een van de
 * accounts schreef de detector "in stappen van hooguit 20%", en de modeltekst ernaast een verhoging van 50% in één
 * stap). Een verhoging van meer dan DREMPELS.budgetWijzigingMin procent wordt de EERSTE stap van budgetstap(); het einddoel
 * van het model valt weg (dat is een verwachting, geen stap), met de zin dat een volgende stap pas na de wachttijd komt en
 * alleen als het rendement boven break-even blijft. Een verlaging blijft zoals het model haar schreef (eigenaar, vraag 12:
 * meer dan 20% mag, met de leerfasezin; een verliespost terugbrengen wacht niet op stappen). Null: niets te begrenzen. Zuiver.
 */
export function begrensBudgetVerhoging(tekst: string): { tekst: string; van: number; naar: number; eerste: number } | null {
  if (!/budget/i.test(tekst) || !verhoogtBudget(tekst)) return null;
  const getal = (t: string) => Number(t.replace(/\.(?=\d{3}\b)/g, "").replace(",", "."));
  const na = ` (eerste stap van hooguit ${DREMPELS.budgetWijzigingMin}%; een volgende stap pas na ${DREMPELS.stapWachtDagenVeilig} dagen, en alleen als de ROAS boven break-even blijft)`;
  const van = new RegExp(String.raw`(\bvan\s+(${VALUTA})?(\d+(?:[.,]\d+)?)\s+(?:naar|tot)\s+)(${VALUTA})?(\d+(?:[.,]\d+)?)`, "i").exec(tekst);
  if (van) {
    const a = getal(van[3]), b = getal(van[5]);
    if (!(a > 0) || !(b > a) || ((b - a) / a) * 100 <= DREMPELS.budgetWijzigingMin + 1e-9) return null;
    const eerste = budgetstap(a, b).stappen[0];
    const valuta = van[4] ?? van[2] ?? "";
    const nieuw = `${van[1]}${valuta}${nlBedrag(eerste)}${na}`;
    return { tekst: tekst.slice(0, van.index) + nieuw + tekst.slice(van.index + van[0].length), van: a, naar: b, eerste };
  }
  const pct = /(\bmet\s+|\+\s*)(\d+(?:[.,]\d+)?)\s*%/i.exec(tekst);
  if (pct) {
    const p = getal(pct[2]);
    if (!(p > DREMPELS.budgetWijzigingMin)) return null;
    const nieuw = `${pct[1]}${DREMPELS.budgetWijzigingMin}%${na}`;
    return { tekst: tekst.slice(0, pct.index) + nieuw + tekst.slice(pct.index + pct[0].length), van: 100, naar: 100 + p, eerste: 100 + DREMPELS.budgetWijzigingMin };
  }
  return null;
}

/** Het rendement van één campagne tegen break-even, voor een budgetverhoging (jury maandrun 19 december 2026, verbeterpunt 2). */
export interface BudgetRendement {
  /** ROAS van de campagne zelf in de focusmaand; null: niet te berekenen. */
  focus: number | null;
  /** ROAS van de campagne zelf in de lopende maand; null: geen kosten in de lopende maand. */
  lopend: number | null;
}

/**
 * Mag het budget van deze campagne omhoog? Alleen als de campagne ZELF in de focusmaand en in de lopende maand boven break-even
 * rendeert (jury maandrun 19 december 2026, verbeterpunt 2: de verhoging op een van de accounts stond op een campagne die in
 * de lopende maand op de helft van break-even zat). Zonder lopende maand (nog geen dag geladen) telt alleen de focusmaand; een
 * campagne zonder kosten in een geladen lopende maand rendeert daar niet. Null: mag; anders de reden. Zuiver.
 */
export function budgetOmhoogBesluit(v: { campagne: string; breakEven: number; rendement: BudgetRendement | null; lopendGeladen: boolean; lopendTot?: string | null }): string | null {
  const nl2 = (x: number) => x.toLocaleString("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const be = nl2(v.breakEven);
  if (!v.rendement || v.rendement.focus === null) return `het rendement van "${v.campagne}" zelf is niet te berekenen; zonder eigen ROAS boven break-even (${be}) geen budget omhoog`;
  if (v.rendement.focus < v.breakEven) return `"${v.campagne}" zat zelf in de focusmaand onder break-even (ROAS ${nl2(v.rendement.focus)} tegen ${be})`;
  if (v.lopendGeladen) {
    if (v.rendement.lopend === null) return `"${v.campagne}" heeft in de lopende maand${v.lopendTot ? ` (t/m ${v.lopendTot})` : ""} geen kosten: eerst nagaan waarom, geen budget omhoog`;
    if (v.rendement.lopend < v.breakEven) return `"${v.campagne}" zit in de lopende maand${v.lopendTot ? ` (t/m ${v.lopendTot})` : ""} onder break-even (ROAS ${nl2(v.rendement.lopend)} tegen ${be}); dat de focusmaand erboven lag, bewijst niet dat meer budget rendeert`;
  }
  return null;
}

/**
 * Het rendement per campagne voor budgetOmhoogBesluit: de focusmaand uit de maandrijen (ads_campaign_monthly), de lopende maand
 * uit de dagrijen na de focusmaand (ads_campaign_daily; de route leest ze al voor "Sinds de focusmaand"). Geen extra lezing:
 * één doorloop over rijen die al geladen zijn, per analyse. Zuiver.
 */
export function budgetRendementUit(v: { focusMaand: string; campagneMaanden: readonly Record<string, unknown>[]; dagRijen: readonly Record<string, unknown>[] }): { perCampagne: (naam: string) => BudgetRendement | null; lopendGeladen: boolean; lopendTot: string | null } {
  const som = (rijen: readonly Record<string, unknown>[], hoort: (r: Record<string, unknown>) => boolean) => {
    const m = new Map<string, { kosten: number; waarde: number }>();
    for (const r of rijen) {
      if (!hoort(r)) continue;
      const k = String(r.campaign_name ?? "").trim().toLowerCase();
      if (!k) continue;
      const t = m.get(k) ?? { kosten: 0, waarde: 0 };
      t.kosten += Number(r.cost) || 0;
      t.waarde += Number(r.conversions_value) || 0;
      m.set(k, t);
    }
    return m;
  };
  const focus = som(v.campagneMaanden, (r) => String(r.month ?? "").slice(0, 7) === v.focusMaand);
  const naFocus = (r: Record<string, unknown>) => String(r.date ?? "").slice(0, 7) > v.focusMaand;
  const lopend = som(v.dagRijen, naFocus);
  const datums = v.dagRijen.filter(naFocus).map((r) => String(r.date).slice(0, 10)).sort();
  const roas = (t: { kosten: number; waarde: number } | undefined) => (t && t.kosten > 0 ? t.waarde / t.kosten : null);
  return {
    perCampagne: (naam) => {
      const k = naam.trim().toLowerCase();
      const f = focus.get(k), l = lopend.get(k);
      return f || l ? { focus: roas(f), lopend: roas(l) } : null;
    },
    lopendGeladen: datums.length > 0,
    lopendTot: datums.at(-1) ?? null,
  };
}

// ── Herverdelen (vraag 15) ──────────────────────────────────────────────────

/**
 * Onbenut budget (eigenaar, vraag 15 (10 dec 2026), en de definitie voor vraag 8): hooguit
 * DREMPELS.onbenutBudgetMaxBenutting procent van dagbudget x dagen besteed, over minstens DREMPELS.onbenutBudgetMinDagen
 * dagen met hetzelfde budget. Het dagbudget van een afgesloten maand is niet bekend (alleen de stand van vandaag): een
 * campagne telt alleen zonder budgetwijziging in de geladen geschiedenis (`budgetGewijzigd === false`); onbekend telt niet.
 */
export function isOnbenut(v: { kosten: number | null; dagbudget: number | null; dagen: number; budgetGewijzigd: boolean | null }): boolean {
  const benutting = v.kosten !== null && v.dagbudget !== null && v.dagbudget > 0 && v.dagen > 0 ? (v.kosten / (v.dagbudget * v.dagen)) * 100 : null;
  return benutting !== null && benutting < DREMPELS.onbenutBudgetMaxBenutting && v.budgetGewijzigd === false && v.dagen >= DREMPELS.onbenutBudgetMinDagen;
}

export interface Ontvanger {
  campagne: string;
  lat: Lat;
  cpa: number | null;
  roas: number | null;
  /** Verlies door budget in de focusmaand (procent); null onbekend. */
  budgetverlies?: number | null;
  /** Conversies per maand (gemiddeld over drie maanden); null onbekend. */
  conversiesPerMaand?: number | null;
}

export interface Bron {
  campagne: string;
  /** onbenut: < 50% besteed over >= 14 dagen met hetzelfde budget; mist_lat: mist de lat aantoonbaar (bewijs, vraag 5). */
  soort: "onbenut" | "mist_lat";
}

export interface Herverdeling {
  /** De bronnen die mogen, in de volgorde van de invoer. */
  van: Bron[];
  /** De ontvangers, wie het meest toevoegt eerst. */
  naar: Ontvanger[];
  /** Bronnen die wegvielen door een afspraak met de klant. */
  beschermd: string[];
  /** Geen ontvanger: de routes waar het geld wel heen kan, elk alleen met een signaal uit de data. */
  routes: string[];
  vragen: string[];
}

/** Een afspraak die afschalen of pauzeren van deze campagne verbiedt of uitstelt (de afspraak gaat altijd voor). */
const beschermt = (a: Afspraak, campagne: string) =>
  !!a.campagne && a.campagne.trim().toLowerCase() === campagne.trim().toLowerCase() && a.ingrepen.some((i) => i === "afschalen" || i === "pauzeren");

/** Hoe ver een ontvanger onder (CPA) of boven (ROAS) de lat zit, als fractie van de lat: groter is meer ruimte. */
const ruimte = (o: Ontvanger) => o.lat.soort === "cpa" ? (o.cpa === null ? -Infinity : (o.lat.waarde - o.cpa) / o.lat.waarde) : (o.roas === null ? -Infinity : (o.roas - o.lat.waarde) / o.lat.waarde);

/**
 * Wat extra budget toevoegt (eigenaar, vraag 15 (10 dec 2026): "kijk waar budget het meest toevoegt: vertoningsaandeel en
 * verlies door budget, afgezet tegen conversies en CPA/ROAS"). Uitvoering, eigen afleiding, te bevestigen:
 *   extra conversies = conversies per maand x budgetverlies / (100 - budgetverlies)
 * (de vertoningen die door budget wegvallen, tegen dezelfde conversieratio als de vertoningen die er wel zijn), gewogen met
 * de ruimte onder de lat: x (1 + ruimte). Zonder budgetverlies of conversies: 0 (dan beslist de ruimte, als tweede sleutel).
 */
export function toegevoegdeWaarde(o: Ontvanger): number {
  const bv = o.budgetverlies ?? null, conv = o.conversiesPerMaand ?? null;
  if (bv === null || conv === null || !(bv > 0) || !(bv < 100) || !(conv > 0)) return 0;
  const r = ruimte(o);
  return conv * (bv / (100 - bv)) * (1 + (Number.isFinite(r) ? Math.max(0, r) : 0));
}

/**
 * Eigenaar, vraag 15 (10 dec 2026), zonder letter, met zijn criterium. Bronnen (uitvoering: de bronnen van voorstel C,
 * te bevestigen): onbenut budget, en campagnes die de lat aantoonbaar missen (bewijs als vraag 5, alleen bij een goede
 * telling: `tellingGroen`). Een afspraak met de klant gaat altijd voor; campagnes zonder bewijs houden hun budget (die
 * komen hier niet binnen). Ontvangers: campagnes met een opschaalkans (opschaalKans), op volgorde van wat extra budget
 * toevoegt (toegevoegdeWaarde: budgetverlies en conversies, gewogen met de ruimte onder de lat), bij gelijke stand wie het
 * verst onder de lat zit. Eerder alleen op de ruimte (voorstel C; review beslisbomen, punt 9).
 *
 * Kunnen de huidige campagnes het niet (geen ontvanger), dan de vier routes van de eigenaar, elk alleen met een signaal:
 * cross-channel (Meta, LinkedIn: altijd als vraag), een ander campagnetype (alleen met zoektermkansen die niet benut
 * worden: `kansTermen` > 0), retargeting (alleen als er geen remarketingcampagne is) en bestaande campagnes uitbouwen.
 */
export function herverdeling(v: {
  bronnen: readonly Bron[]; ontvangers: readonly Ontvanger[]; afspraken?: readonly Afspraak[] | null; tellingGroen: boolean;
  kansTermen?: number | null; heeftRemarketing?: boolean | null;
}): Herverdeling {
  const beschermd: string[] = [];
  const van = v.bronnen.filter((b) => {
    if (b.soort === "mist_lat" && !v.tellingGroen) return false;
    if ((v.afspraken ?? []).some((a) => beschermt(a, b.campagne))) { beschermd.push(b.campagne); return false; }
    return true;
  });
  const naar = [...v.ontvangers].sort((a, b) => toegevoegdeWaarde(b) - toegevoegdeWaarde(a) || ruimte(b) - ruimte(a));
  const vragen: string[] = [];
  const routes: string[] = [];
  if (naar.length === 0) {
    routes.push("cross-channel: hetzelfde publiek via Meta of LinkedIn (als vraag: welke kanalen passen bij de klant?)");
    if ((v.kansTermen ?? 0) > 0) routes.push("een ander campagnetype op de zoektermkansen die nu niet benut worden (zoektermen van Performance Max met conversies die als zoekwoord in geen Search-campagne staan)");
    if (v.heeftRemarketing === false) routes.push("retargeting: er draait geen remarketingcampagne");
    routes.push("bestaande campagnes uitbouwen voor volume (zoekwoorden, producten, doelgroepen)");
    vragen.push("Geen campagne haalt de lat en heeft ruimte: waar mag het budget wel heen (een ander kanaal, een ander campagnetype, retargeting, of bestaande campagnes uitbouwen)?");
  }
  if (naar.length > 0 && van.length === 0) vragen.push("Waar mag het extra budget vandaan komen? Geen campagne heeft onbenut budget of mist de lat aantoonbaar.");
  return { van, naar, beschermd, routes, vragen };
}
