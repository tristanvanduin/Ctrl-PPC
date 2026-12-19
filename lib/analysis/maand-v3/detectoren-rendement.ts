// BUDGET EN RENDEMENT als eigen diagnose, en de HERSTRUCTURERING van een campagnetype (jury maandrun 18 december 2026,
// punten 4 en 7 van het overkoepelende plan).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// Op drie echte accounts beoordeelde de maandanalyse budget en rendement verkeerd of niet:
//   - Een account schaalde in de piekmaand de kosten met ruim anderhalf keer op; de extra uitgave bracht minder op dan
//     break-even (marginale ROAS onder één gedeeld door de marge), en geen woord daarover in "In het kort".
//   - Een account zat in de piekmaand vast op zijn dagbudget (kosten op 99% van dagbudget maal dagen, Google: "beperkt
//     door budget", aanbevolen het dubbele), en de analyse adviseerde "beperk verdere schaal".
//   - Een campagne op Max. conversiewaarde zonder doel droeg een derde van de kosten met een ROAS onder die van het
//     account; één week onder break-even ging verloren in het maandgemiddelde.
//   - Een type dat "daalde" was omgebouwd: de oude campagnes gestopt, nieuwe van hetzelfde type erbij. Per type is dat
//     geen daling maar een vergelijking tussen verschillende campagnes.
//
// ── DE REGELS (drempels in drempels.ts) ─────────────────────────────────────
//
//   MR-01  marginaal rendement   kosten +marginaalMinKostenStijging% maand op maand: de marginale ROAS (diagnose-
//                                feiten.ts) tegen break-even. Eronder: rood (hoofddiagnose, format.ts). Alleen met een
//                                bruikbare waarde (licht W groen, of de waarde schoon uit aankopen of verkopen).
//   BP-01  budgetplafond         een actieve campagne met kosten >= budgetplafondMinBenutting% van dagbudget maal dagen
//                                EN (Google: beperkt door budget, of verlies op budget): het budget is de grens. Niet als
//                                het budget sinds de focusmaand gewijzigd is of de kosten boven PLAFOND_MAX_BENUTTING
//                                liggen (het dagbudget is de stand van vandaag), en alleen vanaf PLAFOND_MIN_AANDEEL% van
//                                de kosten. Rood in de piek bij meer dan de helft van de kosten; anders oranje. Alleen met
//                                een gemeten ROAS boven break-even (en geen MR-01 rood) een budgetverhoging en het verbod
//                                op afschalen ("beperk verdere schaal"); anders een observatie met de vraag.
//   WD-01  waardebieden zonder   een actieve campagne op Max. conversiewaarde (of Max. conversies) zonder doel, met
//          doel                  minstens waardebiedenZonderDoelMinAandeel% van de kosten en een ROAS onder die van het
//                                account: "doel zetten na de piek", ook als een week onder break-even het maandgemiddelde
//                                maskeert (de week staat erbij).
//   herstructurering             campagnes die stoppen en campagnes van hetzelfde type (en met een gedeeld themawoord) die
//                                binnen herstructureringMaanden starten, met meer dan herstructureringNieuwMinAandeel% van
//                                de kosten van dat type in de nieuwe: "omgebouwd", per type niet vergelijkbaar.
//
// LES UIT DE VORIGE RONDE (18 december): een reparatie mag niet doorschieten. Daarom: geen advies over een doel dat er nu
// al staat (de biedstrategie is de stand van vandaag), budget blijft budget (nooit een doelverlaging als terugweg), en een
// eigen budgetverlaging na de focusmaand wordt geëvalueerd, niet opnieuw geadviseerd.
//
// Getest in lib/analysis/maand-v3/__jury_1218_maand_test.ts (verzonnen vormen van de drie accounts, met de tegenvoorbeelden
// van de vorige ronde); nagespeeld op de echte invoer van de drie accounts (alleen lezen, niet in de repo).
//
// Schaal (AGENTS.md): per account een paar lineaire passen over de feiten en de maandrijen van dat account; geen lus over
// accounts, geen IO, geen modelaanroep. Bij 2000 accounts per nacht is dit verwaarloosbaar naast het laden van het blad.

import type { CampagneStrategie } from "@/lib/analysis/actiepoort";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { themaWoorden } from "@/lib/second-opinion/zoektermen";
import { opsomming } from "@/lib/util/tekst";
import { BASIS_AANKOOP_ROAS, BASIS_BREAKEVEN_AANNAME, BASIS_BREAKEVEN_BAND_ONDER, BASIS_BREAKEVEN_KLANT, BASIS_MARGINAAL_ROAS, BASIS_MARGINAAL_ROAS_AANKOOP, BASIS_WEEK_ROAS_CAMPAGNE, MARGE_BAND_BOVEN } from "./diagnose-feiten";
import type { Diagnose, KandidaatActie, MeetLichten, Wijzigingsfeit } from "./diagnose-types";
import { DREMPELS } from "./drempels";
import { BASIS_AANBEVOLEN_BUDGET, BASIS_BIEDSTRATEGIE, maandTekst, type BladFeit, type FeitenBlad } from "./feitenblad";

type Concept = Omit<Diagnose, "id">;

const v = (f: BladFeit | null | undefined) => (f ? `{${f.id}}` : "");
const ids = (...f: Array<BladFeit | null | undefined>): string[] => f.filter((x): x is BladFeit => !!x).map((x) => x.id);
const q = (naam: string) => `"${naam}"`;
const leeg = (): Concept["gevolgen"] => ({ verboden: [], verplicht: [], vragen: [], kandidaatActies: [] });
const nl = (x: number, d = 0) => x.toLocaleString("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });
const dagenIn = (maand: string) => new Date(Date.UTC(Number(maand.slice(0, 4)), Number(maand.slice(5, 7)), 0)).getUTCDate();

/** Een kaal feit (zonder basis) van een account of campagne in een periode. */
function kaal(blad: FeitenBlad, niveau: "account" | "campagne", naam: string, metriek: BladFeit["metriek"], relatie: BladFeit["relatie"] = "waarde", periode = blad.focusMaand): BladFeit | null {
  return blad.feiten.find((f) => f.niveau === niveau && f.naam === naam && f.metriek === metriek && f.relatie === relatie && f.periode === periode && !f.campagne
    && (relatie === "mom" || relatie === "yoy" ? true : !f.basis)) ?? null;
}
const opBasis = (blad: FeitenBlad, basis: string, extra: (f: BladFeit) => boolean = () => true): BladFeit | null =>
  blad.feiten.find((f) => f.basis === basis && extra(f)) ?? null;

/** Break-even op ROAS van het blad: de marge van de klant, anders de aanname (met de onderkant van de band). */
export function breakEven(blad: FeitenBlad): { feit: BladFeit; klant: boolean; onder: BladFeit | null } | null {
  const klant = opBasis(blad, BASIS_BREAKEVEN_KLANT, (f) => f.periode === blad.focusMaand);
  if (klant) return { feit: klant, klant: true, onder: null };
  const aanname = opBasis(blad, BASIS_BREAKEVEN_AANNAME, (f) => f.periode === blad.focusMaand);
  return aanname ? { feit: aanname, klant: false, onder: opBasis(blad, BASIS_BREAKEVEN_BAND_ONDER, (f) => f.periode === blad.focusMaand) } : null;
}

/**
 * Is de conversiewaarde bruikbaar om ROAS tegen break-even te leggen? Licht W groen, of de waarde komt schoon uit aankopen
 * (de meetdiagnose zet dat; waardeSchoon) of uit verkopen (waardeUitVerkopenSinds).
 */
export function waardeBruikbaarVoorRendement(lichten: MeetLichten | null | undefined, schoon: boolean): boolean {
  return schoon || lichten?.waarde === "groen";
}

// ── MR-01: marginaal rendement van een opschaling ───────────────────────────

export interface MarginaalOpties {
  lichten: MeetLichten | null | undefined;
  /** De waarde komt schoon uit aankopen of verkopen (de meetdiagnose). */
  waardeSchoon: boolean;
  /** "na de piek, vanaf ..." of "deze maand". */
  wanneer: string;
  /** De wijzigingsfeiten (diagnose.ts, wijzigingsfeiten): een eigen budgetverlaging na de focusmaand wordt geëvalueerd. */
  wijzigingen?: readonly Wijzigingsfeit[];
  /** Vandaag (YYYY-MM-DD), voor de evaluatiedatum: ligt die op of voor vandaag, dan "nu" (review 19 december 2026, punt 6). */
  vandaag?: string;
  /** De waarde komt via een import in batches en is voor de focusmaand nog niet compleet (de reden bij niet beoordeeld). */
  voorlopig?: boolean;
  /**
   * Review van 19 december 2026, punt 4: op welke waarde de marginale ROAS rekent. "eis": alleen op de aankoopwaarde (een
   * leadaccount: de totale waarde telt de leadwaarde mee); zonder dat feit niet beoordeeld. "voorkeur": de aankoopwaarde als
   * die er is, anders de hele waarde (die al vrijwel helemaal uit aankopen komt). "nee" of weggelaten: de hele waarde.
   */
  opAankopen?: "eis" | "voorkeur" | "nee";
  /**
   * Jury maandrun 19 december 2026, verbeterpunt 6: de budgetverhogingen van de focusmaand uit de geladen geschiedenis (een
   * periodefeit met de stappen, en de campagnes met de grootste stap eerst). De opschaling krijgt zo een naam en een datum.
   */
  opschaling?: { id: string; campagnes: readonly string[] } | null;
}

const BUDGET_OMLAAG = /^budget van .*\(-\d/;
const plusDagen = (iso: string, dagen: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + dagen); return d.toISOString().slice(0, 10); };

/**
 * MR-01. Null als de kosten niet genoeg stegen (geen feit BASIS_MARGINAAL_ROAS) of er geen break-even is. Niet beoordeeld
 * als de waarde niet bruikbaar is (dan zegt een marginale ROAS niets).
 */
export function diagnoseMarginaalRendement(blad: FeitenBlad, opts: MarginaalOpties): Concept | null {
  const margTotaal = opBasis(blad, BASIS_MARGINAAL_ROAS, (f) => f.periode === blad.focusMaand);
  const margAankoop = opBasis(blad, BASIS_MARGINAAL_ROAS_AANKOOP, (f) => f.periode === blad.focusMaand);
  const be = breakEven(blad);
  // Geen opschaling (de kosten stegen niet genoeg; beide feiten volgen dezelfde voorwaarde) of geen break-even: niets.
  if (!margTotaal || !be) return null;
  const opAankoop = opts.opAankopen === "eis" || (opts.opAankopen === "voorkeur" && !!margAankoop);
  const marg = opAankoop ? margAankoop : margTotaal;
  const kostenMom = kaal(blad, "account", "account", "kosten", "mom");
  const waardeMom = kaal(blad, "account", "account", "waarde", "mom");
  const roasNu = opAankoop ? opBasis(blad, BASIS_AANKOOP_ROAS, (f) => f.periode === blad.focusMaand) : kaal(blad, "account", "account", "roas");
  if (!waardeBruikbaarVoorRendement(opts.lichten, opts.waardeSchoon) || !marg) {
    const reden = opts.voorlopig
      ? "De kosten stegen sterk tegen de maand ervoor, maar de verkopen komen via een import in batches en die van deze maand zijn nog niet compleet: het rendement van de extra uitgave is nog niet te lezen."
      : !marg
        ? "De kosten stegen sterk tegen de maand ervoor, maar de waarde van de verkopen in de maand ervoor ontbreekt: het rendement van de extra uitgave op verkopen is niet te lezen (de hele conversiewaarde telt hier leads mee)."
        : "De kosten stegen sterk tegen de maand ervoor, maar de conversiewaarde is nu geen bruikbare stuurmaat: het rendement van de extra uitgave is niet te lezen.";
    return { regel: "MR-01", detector: "rendement", uitkomst: "niet_beoordeeld", label: "rendement van de opschaling niet te beoordelen", toelichting: reden, bewijs: [], zekerheid: "laag", redenNietBeoordeeld: reden, gevolgen: leeg() };
  }
  // De weken van de focusmaand met een ROAS onder break-even (account, ads_account_weekly).
  const weken = blad.feiten.filter((f) => f.niveau === "week" && !f.campagne && !f.basis && f.metriek === "roas" && f.relatie === "waarde" && f.periode === blad.focusMaand)
    .sort((a, b) => a.naam.localeCompare(b.naam));
  const wekenOnder = weken.filter((w) => w.waarde < be.feit.waarde);
  const onder = marg.waarde < be.feit.waarde;
  // Review van 19 december 2026, punt 5: tussen de onderkant van de band en break-even bij de aangenomen marge hangt het
  // oordeel aan de marge. De kern (de vraag van de jury) blijft staan; de actie wacht dan op de marge.
  const inBand = !be.klant && !!be.onder && marg.waarde >= be.onder.waarde;
  const beTekst = be.klant ? `break-even ${v(be.feit)}` : `break-even ${v(be.feit)}${be.onder ? ` (bij een hogere marge lager, tot ${v(be.onder)})` : ""}`;
  // De kern staat in de samenvatting achter het label: kale waarden ({id:waarde}), de bases staan in de toelichting.
  const kale = (f: BladFeit) => `{${f.id}:waarde}`;
  const kern = `marginale ROAS${opAankoop ? " op verkopen" : ""} ${kale(marg)}, ${marg.waarde < be.feit.waarde ? "onder" : "boven"} ${be.klant ? "break-even" : "break-even bij de aangenomen marge"} ${kale(be.feit)}`;
  const opschalingZin = opts.opschaling ? ` De opschaling staat in de geschiedenis: {${opts.opschaling.id}}.` : "";
  const toelichting = `In ${maandTekst(blad.focusMaand)} stegen de kosten ${kostenMom ? v(kostenMom) : "sterk"}${waardeMom && !opAankoop ? ` en de conversiewaarde ${v(waardeMom)}` : ""}: de extra kosten brachten een marginale ROAS${opAankoop ? " op verkopen (alleen de waarde uit aankoop- en verkoopacties)" : ""} van ${v(marg)}, tegen ${beTekst}${roasNu ? `; de ROAS${opAankoop ? " op verkopen" : ""} van de hele maand ${v(roasNu)} verbergt dat` : ""}.${onder && inBand ? " Dat ligt binnen de band van break-even bij een marge tussen de aangenomen en de bovenkant: met een hogere marge is het er nog boven. Eerst de marge." : ""}${wekenOnder.length > 0 ? ` Weken onder break-even: ${wekenOnder.map((w) => `${w.naam} ${v(w)}`).join(", ")}.` : weken.length > 0 ? " Geen hele week onder break-even." : ""}${opschalingZin}`;
  const bewijs = [...ids(marg, be.feit, be.onder, kostenMom, waardeMom, roasNu), ...wekenOnder.map((w) => w.id), ...(opts.opschaling ? [opts.opschaling.id] : [])];
  const duurste = opts.opschaling && opts.opschaling.campagnes.length > 0 ? ` (de grootste stap: "${opts.opschaling.campagnes[0]}")` : "";
  if (!onder) {
    return { regel: "MR-01", detector: "rendement", uitkomst: "groen", label: "het opschalen rendeerde: de extra kosten brachten meer op dan break-even", kern, toelichting, bewijs, zekerheid: "middel", gevolgen: leeg() };
  }
  // De les van 18 december: een eigen budgetverlaging na de focusmaand wordt geëvalueerd, niet opnieuw geadviseerd.
  const eindeFocus = `${blad.focusMaand}-${String(dagenIn(blad.focusMaand)).padStart(2, "0")}`;
  const verlagingen = (opts.wijzigingen ?? []).filter((w) => w.datum > eindeFocus && BUDGET_OMLAAG.test(w.soort)).sort((a, b) => b.datum.localeCompare(a.datum));
  const laatste = verlagingen[0] ?? null;
  const evaluatieOp = laatste ? plusDagen(laatste.datum, DREMPELS.stapWachtDagenVeilig) : null;
  // Review van 19 december 2026, punt 6: een evaluatiedatum die al voorbij is, wordt "nu" (geen "vanaf" in het verleden).
  const evaluatieWanneer = evaluatieOp && opts.vandaag && evaluatieOp <= opts.vandaag.slice(0, 10) ? `nu (de termijn van ${DREMPELS.stapWachtDagenVeilig} dagen verstreek op ${evaluatieOp})` : `vanaf ${evaluatieOp}`;
  const kandidaat: KandidaatActie = laatste
    ? {
      object: "Budget van het account",
      ingreep: `De budgetverlagingen van ${opsomming([...new Set(verlagingen.map((w) => w.datum))].slice(0, 3))} evalueren: rendeert het lagere budget weer boven break-even? Pas daarna een volgende stap, in stappen van hooguit ${DREMPELS.budgetWijzigingMin}%`,
      waarom: "De extra kosten van de opschaling brachten minder op dan break-even; het budget is daarna al verlaagd",
      verwachtEffect: "Zekerheid of het lagere budget weer boven break-even rendeert; geen bedrag te noemen",
      risico: "Laag: evalueren verandert niets aan het account",
      wanneer: evaluatieWanneer,
      laag: "evaluatie",
      waaromNuZo: `Uit de wijzigingsgeschiedenis: ${verlagingen.slice(0, 3).map((w) => w.tekst).join("; ")}`,
      conflicten: ["Niet opnieuw verlagen voordat de vorige verlaging geëvalueerd is: dan is het effect niet te scheiden"],
      bijSucces: "Het budget staat op een niveau waarop de extra kosten boven break-even renderen",
      bijMislukking: "Blijft het rendement onder break-even, dan een volgende verlaging van hooguit 20%; het doel van de biedstrategie blijft staan",
      bewijs,
    }
    : inBand
    ? {
      object: "Budget van het account",
      ingreep: `Eerst de brutomarge vaststellen: bij de aangenomen marge van ${Math.round(DREMPELS.margeAanname * 100)}% renderden de extra kosten onder break-even, bij een marge tot ${Math.round(MARGE_BAND_BOVEN * 100)}% erboven. Ligt de marge zo laag dat break-even boven de marginale ROAS ligt, dan het budget in stappen van hooguit ${DREMPELS.budgetWijzigingMin}% terugbrengen, per campagne de duurste opschaling eerst${duurste}; het doel van de biedstrategie niet veranderen`,
      waarom: "De extra kosten brachten minder op dan break-even bij de aangenomen marge, maar binnen de band van gangbare marges: zonder de echte marge is terugbrengen een gok",
      verwachtEffect: "Zekerheid of de opschaling rendeerde; pas daarna minder kosten die onder break-even renderen",
      risico: "Te vroeg terug kost omzet die bij de echte marge wel rendeerde",
      wanneer: `na de margevraag${opts.wanneer && opts.wanneer !== "deze maand" ? `; ${opts.wanneer}` : ""}`,
      laag: "bijsturing",
      waaromNuZo: "Uit de maandcijfers: de kosten stegen sterk tegen de maand ervoor, de conversiewaarde minder; break-even rust op een aangenomen marge",
      conflicten: ["Een budgetstap kan een leerfase geven; niet tegelijk met een doelwijziging op dezelfde campagne"],
      bijSucces: "De marge is bekend en het budget staat op een niveau waarop de extra kosten boven break-even renderen",
      bijMislukking: "Het budget in dezelfde stap terugzetten; het doel van de biedstrategie blijft staan",
      bewijs,
    }
    : {
      object: "Budget van het account",
      ingreep: `Het budget in stappen van hooguit ${DREMPELS.budgetWijzigingMin}% terugbrengen naar het niveau waarop de extra kosten nog boven break-even renderden, per campagne de duurste opschaling eerst${duurste}; het doel van de biedstrategie niet veranderen`,
      waarom: "De extra kosten van de opschaling brachten minder op dan break-even",
      verwachtEffect: "Minder kosten die onder break-even renderen; de conversiewaarde daalt minder dan de kosten",
      risico: "Te ver terug kost omzet die wel rendeerde: in stappen, met de marginale ROAS als meetpunt",
      wanneer: opts.wanneer,
      laag: "bijsturing",
      waaromNuZo: "Uit de maandcijfers: de kosten stegen sterk tegen de maand ervoor, de conversiewaarde veel minder",
      conflicten: ["Een budgetstap kan een leerfase geven; niet tegelijk met een doelwijziging op dezelfde campagne"],
      bijSucces: "Een ROAS op de extra kosten boven break-even",
      bijMislukking: "Het budget in dezelfde stap terugzetten; het doel van de biedstrategie blijft staan",
      bewijs,
    };
  return {
    regel: "MR-01", detector: "rendement", uitkomst: "rood",
    label: inBand ? "opschalen onder break-even bij de aangenomen marge: de extra kosten brachten minder op dan break-even, binnen de band van gangbare marges" : "opschalen onder break-even: de extra kosten brachten minder op dan break-even",
    // Review van 19 december 2026, punt 5: op een aangenomen marge hoogstens middel; hoog alleen met de marge van de klant.
    kern, toelichting, bewijs, zekerheid: be.klant && (opts.waardeSchoon || opts.lichten?.waarde === "groen") ? "hoog" : "middel",
    gevolgen: { ...leeg(), verboden: ["geen_budget_x_cpa_rekensom"], vragen: ["Welke brutomarge geldt echt? Met de marge ligt break-even vast, en daarmee hoe ver het budget terug moet."], kandidaatActies: [kandidaat] },
  };
}

// ── BP-01: budgetplafond ────────────────────────────────────────────────────

export interface PlafondOpties {
  strategieen: readonly CampagneStrategie[] | null | undefined;
  /** De focusmaand is een piekmaand (seizoensdiagnose). */
  piek: boolean;
  lichten: MeetLichten | null | undefined;
  waardeSchoon: boolean;
  /** "deze maand", of "na de meetfix; nu voorbereiden" bij een kapotte telling. */
  wanneer: string;
  /**
   * MR-01 is rood: de opschaling van de focusmaand rendeerde marginaal onder break-even. Dan geen budgetverhoging en geen
   * verbod op afschalen (de diagnoses zouden elkaar tegenspreken); het plafond staat er als observatie.
   */
  marginaalOnder?: boolean;
  /**
   * Campagnes met een budgetwijziging sinds het begin van de focusmaand (diagnose.ts, budgetWijzigingenDekkend). Het dagbudget
   * is de stand van VANDAAG: na zo'n wijziging zegt het niets over het plafond in de focusmaand (de naspeling van 18 december:
   * een budget dat na de focusmaand sterk verlaagd was, gaf een benutting van ruim 300%). Null: geschiedenis niet dekkend.
   */
  budgetGewijzigd?: ReadonlySet<string> | null;
}

/**
 * Boven dit deel van dagbudget maal dagen (procent) was het budget in de focusmaand niet het budget van vandaag (Google geeft
 * per maand hooguit dagbudget maal dagen uit): dan geen plafondoordeel op die campagne. Herkomst: eigen afleiding: 5% marge
 * voor afronding en een wijziging in de laatste dagen.
 */
export const PLAFOND_MAX_BENUTTING = 105;
/**
 * De campagnes op het plafond dragen samen minstens zoveel procent van de kosten van het account; daaronder is het een
 * campagne met een klein budget, geen budgetplafond van het account (de naspeling van 18 december: 1% en 3% van de kosten gaven
 * een eigen diagnose). Herkomst: eigen afleiding: een tiende van de kosten verschuift het resultaat van de maand zichtbaar.
 */
export const PLAFOND_MIN_AANDEEL = 10;

/** Afschalen, de schaal beperken of het budget verlagen (actieteksten van het model). */
export const AFSCHALEN = /\bbeperk\w*\s+(?:\w+\s+){0,2}schaal\b|\bafschal\w*|\bschaal\s+\w*\s*af\b|\bbudget\w*\s+(?:\w+\s+){0,3}(?:verlag\w*|omlaag|terug(?:brengen|zetten)?)\b|\bverlaag\w*\s+(?:\w+\s+){0,3}(?:dag)?budget/i;

/**
 * BP-01. Null zonder campagne op het plafond. De ROAS tegen break-even: de ROAS op aankopen als de waarde schoon uit
 * aankopen komt, anders de ROAS van het account (alleen bij een groene waarde).
 */
export function diagnoseBudgetplafond(blad: FeitenBlad, opts: PlafondOpties): Concept | null {
  const dagen = dagenIn(blad.focusMaand);
  const accKosten = kaal(blad, "account", "account", "kosten");
  if (!accKosten || !(accKosten.waarde > 0)) return null;
  type Rij = { naam: string; kosten: BladFeit; budget: BladFeit; benutting: number; aanbevolen: BladFeit | null; verlies: BladFeit | null; beperkt: boolean; roas: BladFeit | null };
  const rijen: Rij[] = [];
  for (const c of opts.strategieen ?? []) {
    if (!c.actief) continue;
    const kosten = kaal(blad, "campagne", c.naam, "kosten");
    const budget = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === c.naam && f.metriek === "budget" && f.basis === BASIS_BIEDSTRATEGIE) ?? null;
    if (!kosten || !budget || !(budget.waarde > 0)) continue;
    const benutting = (kosten.waarde / (budget.waarde * dagen)) * 100;
    const verlies = kaal(blad, "campagne", c.naam, "is_budget");
    const beperkt = (c.primaireStatusRedenen ?? []).some((r) => /BUDGET_CONSTRAINED/i.test(r)) || (verlies !== null && verlies.waarde >= DREMPELS.budgetverliesSignaal);
    if (benutting < DREMPELS.budgetplafondMinBenutting || !beperkt) continue;
    if (benutting > PLAFOND_MAX_BENUTTING || opts.budgetGewijzigd?.has(c.naam)) continue;
    const aanbevolen = blad.feiten.find((f) => f.niveau === "campagne" && f.naam === c.naam && f.metriek === "budget" && f.basis === BASIS_AANBEVOLEN_BUDGET) ?? null;
    rijen.push({ naam: c.naam, kosten, budget, benutting, aanbevolen, verlies, beperkt: (c.primaireStatusRedenen ?? []).some((r) => /BUDGET_CONSTRAINED/i.test(r)), roas: kaal(blad, "campagne", c.naam, "roas") });
  }
  if (rijen.length === 0) return null;
  rijen.sort((a, b) => b.kosten.waarde - a.kosten.waarde);
  const aandeel = (rijen.reduce((x, r) => x + r.kosten.waarde, 0) / accKosten.waarde) * 100;
  if (aandeel < PLAFOND_MIN_AANDEEL) return null;
  const be = breakEven(blad);
  const aankoopRoas = opBasis(blad, BASIS_AANKOOP_ROAS, (f) => f.periode === blad.focusMaand);
  const roasFeit = opts.waardeSchoon && aankoopRoas ? aankoopRoas : opts.lichten?.waarde === "groen" ? kaal(blad, "account", "account", "roas") : null;
  // Jury maandrun 19 december 2026, verbeterpunt 1: "rendeert" gaat over de campagne ZELF, niet over het account. Het oordeel
  // over elke campagne op het plafond rustte op de ROAS van het hele account: een campagne onder break-even "remde rendabele
  // verkopen" omdat de rest van het account het gemiddelde optilde. Nu: de eigen ROAS van de campagne in de focusmaand (de
  // conversiewaarde van de campagne gedeeld door haar kosten; alleen als de waarde bruikbaar is, zie roasFeit), tegen break-even.
  // Zonder eigen ROAS geen oordeel over die campagne.
  const waardeBruikbaar = !!roasFeit;
  const rendeertCampagne = (r: Rij) => waardeBruikbaar && !!be && !!r.roas && r.roas.waarde >= be.feit.waarde;
  const rendabel = rijen.filter(rendeertCampagne);
  const rendeert = rendabel.length > 0;
  // Alleen met een gemeten rendement boven break-even (en geen opschaling die marginaal onder break-even rendeerde) een
  // budgetverhoging en een verbod op afschalen; anders het plafond als observatie met de vraag (les vorige ronde: niet doorschieten).
  const bovenBreakEven = rendeert && !opts.marginaalOnder;
  const vorigJaar = kaal(blad, "account", "account", "kosten", "waarde", maandPlus(blad.focusMaand, -12));
  const kostenYoy = kaal(blad, "account", "account", "kosten", "yoy");
  const rood = opts.piek && aandeel > 50;
  const eigenRoas = (r: Rij) => (waardeBruikbaar && be && r.roas ? `, ROAS van de campagne zelf ${v(r.roas)} (${r.roas.waarde >= be.feit.waarde ? "boven" : "onder"} break-even)` : "");
  const regels = rijen.map((r) => `${q(r.naam)}: kosten ${v(r.kosten)}, ${nl(r.benutting)}% van het dagbudget ${v(r.budget)} maal ${dagen} dagen${r.beperkt ? ", Google: beperkt door budget" : ""}${r.verlies ? `, verloren op budget ${v(r.verlies)}` : ""}${r.aanbevolen ? `, aanbevolen ${v(r.aanbevolen)}` : ""}${eigenRoas(r)}`);
  // Jury maandrun 19 december 2026, verbeterpunt 2: "het budget remde rendabele verkopen" is een hypothese, geen vaststelling:
  // of extra budget rendeert, laat pas een stap van hooguit 20% met een meetpunt zien (de extra kosten renderen lager dan het
  // gemiddelde).
  const oordeel = !rendeert
    ? "geen campagne op het plafond rendeert zelf boven break-even, dus extra budget is geen vanzelfsprekendheid"
    : opts.marginaalOnder
      ? "erboven gemiddeld, maar de extra kosten van deze maand renderden eronder"
      : `${rendabel.length === rijen.length ? "de campagnes op het plafond renderen zelf erboven" : `alleen ${opsomming(rendabel.map((r) => q(r.naam)))} rendeert zelf erboven`}; of meer budget ook rendabele verkopen oplevert, is een vraag die pas een stap van hooguit ${DREMPELS.budgetWijzigingMin}% met een meetpunt beantwoordt (extra kosten renderen lager dan het gemiddelde)`;
  const toelichting = `${regels.join("; ")}. Samen ${nl(aandeel)}% van de kosten van het account${opts.piek ? " in de piekmaand" : ""}.${opts.marginaalOnder ? " De opschaling van deze maand rendeerde marginaal onder break-even (zie het rendement van de opschaling): extra budget is hier geen vanzelfsprekendheid." : ""}${vorigJaar ? ` Dezelfde maand vorig jaar: kosten ${v(vorigJaar)}${kostenYoy ? ` (nu ${v(kostenYoy)})` : ""}.` : ""}${roasFeit && be ? ` ROAS van het account ${opts.waardeSchoon && aankoopRoas ? "op aankopen " : ""}${v(roasFeit)} tegen break-even ${v(be.feit)}; ${oordeel}.` : ""}`;
  const bewijs = [...rijen.flatMap((r) => ids(r.kosten, r.budget, r.aanbevolen, r.verlies, waardeBruikbaar ? r.roas : null)), ...ids(vorigJaar, kostenYoy, roasFeit, be?.feit)];
  // De verhoging alleen op een campagne die zelf boven break-even rendeert (de grootste daarvan); de rest staat als observatie.
  const eerste = rendabel[0] ?? rijen[0];
  const kandidaat: KandidaatActie = {
    object: eerste.naam,
    // Review van 19 december 2026, punt 7 (les #50: geen advies tegen de lopende stand in): het oordeel rust op de focusmaand;
    // eerst de lopende maand nalopen, pas dan verhogen.
    ingreep: `Eerst de lopende maand nalopen (ROAS${opts.waardeSchoon ? " op aankopen" : ""} boven break-even, geen dagen zonder conversies); dan het dagbudget in stappen van hooguit ${DREMPELS.budgetWijzigingMin}% verhogen${eerste.aanbevolen ? " richting het aanbevolen budget" : ""}${rendabel.length > 1 ? ` (ook ${opsomming(rendabel.slice(1, 3).map((r) => q(r.naam)))})` : ""}, zolang de ROAS${opts.waardeSchoon ? " op aankopen" : ""} boven break-even blijft; ${DREMPELS.stapWachtDagenVeilig} dagen tussen de stappen`,
    waarom: "De campagne gaf haar hele dagbudget uit en Google meldt dat het budget haar beperkt",
    verwachtEffect: "Meer vertoningen en verkopen op het moment dat er vraag is; de marginale opbrengst ligt lager dan het gemiddelde",
    risico: "Extra budget levert minder op dan het gemiddelde; ook een budgetwijziging kan een leerfase geven",
    wanneer: `na controle van de lopende maand${opts.wanneer && opts.wanneer !== "deze maand" ? `; ${opts.wanneer}` : ""}`,
    laag: "bijsturing",
    waaromNuZo: `Uit de sync: dagbudget en de status van Google (stand van vandaag) naast de kosten van ${maandTekst(blad.focusMaand)}; de lopende maand is nog niet beoordeeld`,
    conflicten: ["Niet tegelijk met een doelwijziging op dezelfde campagne: dan is het effect niet te scheiden"],
    bijSucces: "De campagne is niet meer beperkt door budget, met een ROAS boven break-even",
    bijMislukking: "Het budget in dezelfde stap terugzetten als de ROAS onder break-even zakt",
    bewijs: ids(eerste.kosten, eerste.budget, eerste.aanbevolen),
  };
  return {
    regel: "BP-01", detector: "budget", uitkomst: rood ? "rood" : "oranje",
    label: `budgetplafond${opts.piek ? " in de piek" : ""}: de campagnes gaven hun hele dagbudget uit en ${rijen.some((r) => r.beperkt) ? "Google meldt dat het budget ze beperkt" : "verliezen vertoningen op budget"}${bovenBreakEven ? (rendabel.length === rijen.length ? "; het rendement ligt boven break-even" : `; alleen ${opsomming(rendabel.map((r) => r.naam))} rendeert zelf boven break-even`) : ""}`,
    toelichting, bewijs, zekerheid: roasFeit ? "hoog" : "middel",
    // De campagnes die zelf boven break-even renderen eerst: het verbod op afschalen (BP-01, format.ts) geldt alleen voor hen.
    campagnes: bovenBreakEven ? rendabel.map((r) => r.naam) : rijen.map((r) => r.naam),
    gevolgen: {
      ...leeg(),
      // De les van de vorige ronde: afschalen staat er niet in zolang de ROAS boven break-even ligt.
      verboden: bovenBreakEven ? ["geen_budget_x_cpa_rekensom", "geen_afschalen_op_budgetplafond"] : ["geen_budget_x_cpa_rekensom"],
      vragen: ["Is het dagbudget in de piek bewust zo laag gehouden (een vast maandbudget), of mag het mee met de vraag zolang het rendement boven break-even ligt?"],
      kandidaatActies: bovenBreakEven ? [kandidaat] : [],
    },
  };
}

// ── WD-01: waardebieden zonder doel ─────────────────────────────────────────

export interface WaardebiedenOpties {
  strategieen: readonly CampagneStrategie[] | null | undefined;
  lichten: MeetLichten | null | undefined;
  waardeSchoon: boolean;
  /** De eerste dag na de piek, of null buiten de piek. */
  naPiek: string | null;
}

/**
 * WD-01. Null zonder kandidaat. Alleen met een bruikbare waarde; de strategie en het doel zijn de stand van VANDAAG, dus
 * een campagne die sinds de focusmaand een doel kreeg, valt er vanzelf uit (de les van 18 december: geen advies over een
 * doel dat al hersteld is).
 */
export function diagnoseWaardebiedenZonderDoel(blad: FeitenBlad, opts: WaardebiedenOpties): Concept | null {
  if (!waardeBruikbaarVoorRendement(opts.lichten, opts.waardeSchoon)) return null;
  const accKosten = kaal(blad, "account", "account", "kosten");
  const accRoas = kaal(blad, "account", "account", "roas");
  if (!accKosten || !accRoas || !(accKosten.waarde > 0)) return null;
  const be = breakEven(blad);
  const zonderDoel = (c: CampagneStrategie) => c.actief && (c.strategie === "max_conversiewaarde" || c.strategie === "max_conversies")
    && (c.doelBron === "geen" || (c.doel === null && c.doelBron !== "portfolio_onbekend"));
  type Rij = { c: CampagneStrategie; kosten: BladFeit; roas: BladFeit; aandeel: number; weken: BladFeit[] };
  const rijen: Rij[] = [];
  for (const c of (opts.strategieen ?? []).filter(zonderDoel)) {
    const kosten = kaal(blad, "campagne", c.naam, "kosten");
    const roas = kaal(blad, "campagne", c.naam, "roas");
    if (!kosten || !roas) continue;
    const aandeel = (kosten.waarde / accKosten.waarde) * 100;
    if (aandeel < DREMPELS.waardebiedenZonderDoelMinAandeel || roas.waarde >= accRoas.waarde) continue;
    const weken = be ? blad.feiten.filter((f) => f.niveau === "week" && f.campagne === c.naam && f.basis === BASIS_WEEK_ROAS_CAMPAGNE && f.waarde < be.feit.waarde).sort((a, b) => a.waarde - b.waarde) : [];
    rijen.push({ c, kosten, roas, aandeel, weken });
  }
  if (rijen.length === 0) return null;
  rijen.sort((a, b) => b.kosten.waarde - a.kosten.waarde);
  const wanneer = opts.naPiek ? `na de piek, vanaf ${opts.naPiek}` : "deze maand";
  const toelichting = rijen.map((r) => `${q(r.c.naam)} (${r.c.strategie === "max_conversiewaarde" ? "Max. conversiewaarde" : "Max. conversies"} zonder doel): kosten ${v(r.kosten)}, ${nl(r.aandeel)}% van het account, ROAS ${v(r.roas)} tegen ${v(accRoas)} voor het account${r.weken.length > 0 && be ? `; week onder break-even ${v(be.feit)}: ${r.weken.slice(0, 2).map((w) => `${w.naam} ${v(w)}`).join(", ")} (het maandgemiddelde verbergt die)` : ""}`).join("; ");
  const eerste = rijen[0];
  const opWaarde = eerste.c.strategie === "max_conversiewaarde";
  return {
    regel: "WD-01", detector: "rendement", uitkomst: "oranje",
    label: "slim bieden zonder doel op een groot deel van de kosten, met een rendement onder dat van het account",
    toelichting: `${toelichting}.`,
    bewijs: rijen.flatMap((r) => [...ids(r.kosten, r.roas), ...r.weken.slice(0, 2).map((w) => w.id)]).concat(ids(accRoas, be?.feit)),
    zekerheid: "middel", campagnes: rijen.map((r) => r.c.naam),
    gevolgen: {
      ...leeg(),
      vragen: [],
      kandidaatActies: [{
        object: eerste.c.naam,
        ingreep: opWaarde
          ? `Een Doel-ROAS zetten, op of boven break-even, na de piek; tot dan de weken onder break-even volgen`
          : `Een Doel-CPA zetten, onder de kosten per conversie die break-even haalt, na de piek; tot dan de weken onder break-even volgen`,
        waarom: "Zonder doel koopt het algoritme in een dure week ook veilingen onder break-even; het maandgemiddelde verbergt dat",
        verwachtEffect: "Minder kosten in de weken die onder break-even renderen; mogelijk iets minder volume",
        risico: "Een te streng doel remt het volume; een doelwijziging kan een leerfase geven, dus buiten de piek",
        wanneer,
        laag: "bijsturing",
        waaromNuZo: "Uit de sync: de biedstrategie (stand van vandaag) zonder doel, en de ROAS per week uit de dagcijfers",
        conflicten: ["Niet tegelijk met een budgetwijziging op dezelfde campagne: dan is het effect niet te scheiden"],
        bijSucces: "Een ROAS per week die niet meer onder break-even zakt",
        bijMislukking: "Het doel weghalen (terug naar zonder doel); de schade is een leerfase",
        bewijs: [...ids(eerste.kosten, eerste.roas), ...eerste.weken.slice(0, 2).map((w) => w.id)],
      }],
    },
  };
}

// ── Herstructurering per campagnetype ───────────────────────────────────────

export interface Herstructurering {
  type: string;
  /** Campagnes van dit type die stopten (laatste maand met kosten vóór de focusmaand). */
  gestopt: string[];
  /** Campagnes van dit type die startten en een gestopte vervangen (gedeeld themawoord, binnen het venster). */
  gestart: string[];
  /** Het aandeel van de kosten van dit type in de focusmaand in de gestarte campagnes (0..100). */
  nieuwAandeel: number;
  /** Per gestarte campagne de gestopte die ze vervangt (voor de ontleding per campagne). */
  paren: Array<{ nieuw: string; oud: string[] }>;
}

export interface CampagneMaand { naam: string; type: string; maand: string; kosten: number }

/**
 * Herstructureringen (zie de kop). Zuiver: per type de eerste en laatste maand met kosten per campagne. Een gestopte
 * campagne stopte binnen de twaalf maanden t/m de maand vóór de focusmaand; een gestarte begon binnen die twaalf maanden;
 * een paar deelt een themawoord (themaWoorden) en de start ligt hooguit DREMPELS.herstructureringMaanden voor of na het
 * stoppen.
 */
export function herstructureringen(rijen: readonly CampagneMaand[], focus: string): Herstructurering[] {
  const per = new Map<string, { type: string; eerste: string; laatste: string; focus: number }>();
  for (const r of rijen) {
    if (!/^\d{4}-\d{2}$/.test(r.maand) || r.maand > focus || !(r.kosten > 0) || !r.type) continue;
    const t = per.get(r.naam) ?? { type: r.type.toUpperCase(), eerste: r.maand, laatste: r.maand, focus: 0 };
    if (r.maand < t.eerste) t.eerste = r.maand;
    if (r.maand > t.laatste) t.laatste = r.maand;
    if (r.maand === focus) t.focus += r.kosten;
    per.set(r.naam, t);
  }
  const van = maandPlus(focus, -12);
  const afstand = (a: string, b: string) => Math.abs((Number(a.slice(0, 4)) - Number(b.slice(0, 4))) * 12 + Number(a.slice(5, 7)) - Number(b.slice(5, 7)));
  // Review van 19 december 2026, punt 10: de themawoorden één keer per campagne, zonder algemene woorden (OMBOUW_STOPWOORDEN,
  // en een woord dat in meer dan de helft van de campagnes van het account staat), en een index van woord naar gestopte
  // campagnes per type. Zo is het werk lineair in het aantal campagnes maal hun woorden, niet kwadratisch.
  const woordenVan = new Map<string, Set<string>>();
  const telling = new Map<string, number>();
  for (const naam of per.keys()) {
    const w = new Set([...themaWoorden(naam)].filter((x) => !OMBOUW_STOPWOORDEN.has(x)));
    woordenVan.set(naam, w);
    for (const x of w) telling.set(x, (telling.get(x) ?? 0) + 1);
  }
  const algemeen = (x: string) => per.size >= OMBOUW_MIN_CAMPAGNES_VOOR_FREQUENTIE && (telling.get(x) ?? 0) * 2 > per.size;
  const perType = new Map<string, { leden: Array<[string, { type: string; eerste: string; laatste: string; focus: number }]>; index: Map<string, string[]> }>();
  for (const [naam, t] of per) {
    const g = perType.get(t.type) ?? { leden: [], index: new Map<string, string[]>() };
    g.leden.push([naam, t]);
    if (t.laatste < focus && t.laatste >= van) for (const x of woordenVan.get(naam) ?? []) if (!algemeen(x)) g.index.set(x, [...(g.index.get(x) ?? []), naam]);
    perType.set(t.type, g);
  }
  const uit: Herstructurering[] = [];
  for (const [type, { leden, index }] of perType) {
    const paren: Herstructurering["paren"] = [];
    for (const [nieuw, t] of leden) {
      if (!(t.eerste > van)) continue;
      const kandidaten = new Set<string>();
      for (const x of woordenVan.get(nieuw) ?? []) if (!algemeen(x)) for (const o of index.get(x) ?? []) kandidaten.add(o);
      const oud = [...kandidaten].filter((naam) => {
        const o = per.get(naam)!;
        return naam !== nieuw && afstand(t.eerste, o.laatste) <= DREMPELS.herstructureringMaanden && o.eerste < t.eerste;
      }).sort((a, b) => a.localeCompare(b));
      if (oud.length > 0) paren.push({ nieuw, oud });
    }
    if (paren.length === 0) continue;
    const totaal = leden.reduce((x, [, t]) => x + t.focus, 0);
    const nieuwKosten = paren.reduce((x, p) => x + (per.get(p.nieuw)?.focus ?? 0), 0);
    const nieuwAandeel = totaal > 0 ? (nieuwKosten / totaal) * 100 : 0;
    uit.push({ type, gestopt: [...new Set(paren.flatMap((p) => p.oud))], gestart: paren.map((p) => p.nieuw), nieuwAandeel, paren });
  }
  return uit.sort((a, b) => b.nieuwAandeel - a.nieuwAandeel || a.type.localeCompare(b.type));
}

/**
 * Woorden in campagnenamen die over de opzet gaan, niet over het thema (review van 19 december 2026, punt 10): "Feed Only",
 * "tROAS", "Product", "Model" verbonden campagnes die niets met elkaar te maken hebben. Aanvulling op de structuurwoorden van
 * themaWoorden. Herkomst: eigen afleiding (woorden over feed, biedstrategie, doel en opzet, geen thema).
 */
export const OMBOUW_STOPWOORDEN: ReadonlySet<string> = new Set([
  "feed", "feeds", "only", "troas", "tcpa", "roas", "cpa", "product", "products", "producten", "model", "models", "modellen",
  "sale", "sales", "verkoop", "value", "waarde", "target", "doel", "budget", "shop", "webshop", "online", "store",
  "eur", "int", "global", "prio", "priority", "low", "medium", "best", "bestsellers", "sellers", "collectie", "collection",
  "asset", "assets", "group", "groep", "groups", "groepen", "cat", "categorie", "category", "categories", "alle", "overige",
  "feedonly", "lead", "leads", "clicks", "klik", "kliks", "traffic", "verkeer", "awareness", "pmx", "spm",
]);
/** Vanaf zoveel campagnes telt een woord in meer dan de helft van de campagnes als algemeen (een merknaam in elke naam). */
export const OMBOUW_MIN_CAMPAGNES_VOOR_FREQUENTIE = 6;

/** Herstructureringen boven de drempel (meer dan de helft van de kosten van het type in nieuwe campagnes). */
export const isOmgebouwd = (h: Herstructurering): boolean => h.nieuwAandeel > DREMPELS.herstructureringNieuwMinAandeel;

/** Van het blad: de kosten per campagne per maand (kaal) met het type van het blad. */
export function campagneMaandenUitBlad(blad: FeitenBlad): CampagneMaand[] {
  const types = blad.campagneTypes ?? new Map<string, string>();
  return blad.feiten.filter((f) => f.niveau === "campagne" && f.metriek === "kosten" && f.relatie === "waarde" && !f.basis && /^\d{4}-\d{2}$/.test(f.periode))
    .map((f) => ({ naam: f.naam, type: types.get(f.naam) ?? "", maand: f.periode, kosten: f.waarde }));
}

/** Van de ruwe maandrijen (ads_campaign_monthly): voor de samenvatting in de route. */
export function campagneMaandenUitRijen(rijen: readonly Record<string, unknown>[]): CampagneMaand[] {
  return rijen.map((r) => ({ naam: String(r.campaign_name ?? "").trim(), type: String(r.campaign_type ?? "").toUpperCase(), maand: String(r.month ?? "").slice(0, 7), kosten: Number(r.cost ?? 0) || 0 }))
    .filter((r) => r.naam);
}
