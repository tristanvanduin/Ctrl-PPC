// De TWEE MEETLICHTEN van de maandanalyse (beslisbomen pakket 1, 10 december 2026).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De meetdiagnose gaf één licht. Een account met een goede telling en een kapotte waarde (de klant van de gouden
// standaard: 70 tot 80 conversies per maand, een waarde per conversie tussen 8 en 1.256) kreeg zo hetzelfde rood als
// een account waar niets meer geteld werd, en mocht dus ook niet op CPA of aantallen beoordeeld worden. Eigenaar,
// vraag 1 (10 dec 2026), keuze C: telling en waarde apart.
//
//   T (telling)  mag je sturen op conversies, CPA en Doel-CPA?
//   W (waarde)   mag je sturen op ROAS en waardebieden?
//
// De regels, elk met zijn herkomst:
//   - T kapot: geen enkel oordeel op conversies, CPA of ROAS; de meetfix dringend (vraag 1).
//   - W kapot, T goed: CPA en aantallen mogen; ROAS alleen als richting over minstens 3 maanden, nooit per maand en
//     nooit als reden om budget weg te halen (vraag 1). Waarde schatten mag als INDICATIE (vraag 1).
//   - T mag groen op een stabiele reeks; W hoogstens oranje zolang de conversieacties niet bekend zijn (vraag 2, C).
//   - Het telalarm (verduidelijking 9, GEWIJZIGD door de eigenaar op 10 dec): rood alleen als de conversies van een
//     maand hooguit een derde van normaal zijn (mediaan van de 6 maanden ervoor) EN de Poisson-kans op zo weinig
//     kleiner is dan 5%, terwijl kosten en klikken binnen +-25% blijven; oranje als alleen het eerste geldt.
//   - De spreiding van de waarde per conversie (W) telt alleen maanden met minstens 15 conversies (eigen afleiding,
//     uitvoering van vraag 9; drempels.ts waardereeksMinConversies).
//   - Een GA4-import en een tag die allebei primair meetellen: T en W oranje met de vraag welke leidend is (vraag 21, A).
//   - Enhanced Conversions, consent mode en meten via de eigen server veranderen het licht niet: een actie na het
//     herstel (vraag 21). Retouren: alleen een voorzichtige vraag.
//   - De meetfix in drie stappen (vraag 7, C): herstellen wat kapot is nu, een nieuwe leidende actie nu als secundair,
//     primair zetten na 14 dagen naast de oude (in de piek: na de piek).
//   - Wanneer W telt (eigen afleiding, beslisboom meting hoofdstuk 0): als een actieve campagne op waarde biedt, of
//     als het account orders of gemengd is, of als het type onbekend is. Een leadaccount dat op telling biedt, stuurt
//     niet op W: daar beslist W de uitkomst niet, de verboden op ROAS en waardebieden gelden wel.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__meting_lichten_test.ts.

import { median } from "@/lib/util/stats";
import { poissonKansHoogstens } from "@/lib/signals/toeval";
import { DREMPELS } from "./drempels";
import type { Diagnose, DiagnoseUitkomst, KandidaatActie, Licht, MeetLichten, PoortRegelId } from "./diagnose-types";

const RANG: Record<Licht, number> = { groen: 0, onbekend: 1, oranje: 2, rood: 3 };

/** Het slechtste licht; onbekend is nooit groen (GO7) maar beter dan oranje. */
export function slechtste(...lichten: Licht[]): Licht {
  return lichten.reduce<Licht>((a, b) => (RANG[b] > RANG[a] ? b : a), "groen");
}

// ── Licht T: het telalarm (verduidelijking 9) ───────────────────────────────

export interface MaandTelling {
  maand: string;
  conversies: number;
  /** Null: niet gemeten (de route leverde geen kosten of klikken voor die maand). */
  kosten: number | null;
  klikken: number | null;
}

export interface TelAlarm {
  licht: Licht;
  /** Het normale niveau: de mediaan van de conversies in de basismaanden; null zonder basis. */
  normaal: number | null;
  /** De Poisson-kans op zo weinig (of minder) conversies bij het normale niveau. */
  kans: number | null;
  reden: string;
}

/**
 * Eigenaar, verduidelijking 9 (10 dec 2026): is de telling van `maand` weggevallen? Rood als de conversies hooguit een
 * derde van normaal zijn EN de kans dat het toeval is kleiner dan 5% (Poisson, P(X <= gemeten | lambda = normaal)),
 * terwijl kosten en klikken binnen +-25% van hun mediaan blijven. ORANJE als alleen het eerste geldt (in de gaten houden,
 * geen alarm): dus ook als de daling binnen toeval valt, als het verkeer zelf veranderde, of als kosten of klikken niet
 * gemeten zijn (dan is de stabiliteit niet te toetsen; review beslisbomen, punt 1: dat gaf eerder "groen"). Werkt ook
 * bij 3 tot 5 conversies per maand: bij normaal 4 is alleen 0 rood. Onbekend zonder zes basismaanden of zonder conversies
 * in de basis. Groen alleen als de conversies boven een derde van normaal liggen.
 */
export function telAlarm(reeks: readonly MaandTelling[], maand: string): TelAlarm {
  const nu = reeks.find((r) => r.maand === maand);
  const basis = reeks.filter((r) => r.maand < maand).sort((a, b) => a.maand.localeCompare(b.maand)).slice(-DREMPELS.telAlarmBasisMaanden);
  if (!nu || basis.length < DREMPELS.telAlarmBasisMaanden) return { licht: "onbekend", normaal: null, kans: null, reden: "minder dan zes maanden om het normale niveau te bepalen" };
  const normaal = median(basis.map((r) => r.conversies));
  if (normaal === null || !(normaal > 0)) return { licht: "onbekend", normaal, kans: null, reden: "geen conversies in de maanden ervoor" };
  /** true: binnen de band; false: erbuiten; null: niet te toetsen (geen meting, of een mediaan van nul). */
  const stabiel = (wat: "kosten" | "klikken"): boolean | null => {
    const nuW = nu[wat];
    const vals = basis.map((r) => r[wat]);
    if (nuW === null || vals.some((x) => x === null)) return null;
    const m = median(vals as number[]);
    if (m === null || !(m > 0)) return null;
    return Math.abs(nuW - m) / m <= DREMPELS.telAlarmStabielBand;
  };
  const deel = nu.conversies <= normaal * DREMPELS.telAlarmMaxDeel;
  const kans = poissonKansHoogstens(nu.conversies, normaal);
  if (!deel) return { licht: "groen", normaal, kans, reden: "de conversies liggen boven een derde van het normale niveau" };
  const k = stabiel("kosten"), c = stabiel("klikken");
  if (k === null || c === null) return { licht: "oranje", normaal, kans, reden: "de conversies liggen onder een derde van het normale niveau; of kosten en klikken gelijk bleven, is niet te toetsen (niet gemeten): in de gaten houden" };
  if (!k || !c) return { licht: "oranje", normaal, kans, reden: "de conversies liggen onder een derde van het normale niveau, maar kosten of klikken veranderden ook: het verkeer kan de daling verklaren; in de gaten houden" };
  if (kans < DREMPELS.telAlarmMaxKans) return { licht: "rood", normaal, kans, reden: "de conversies vielen weg terwijl kosten en klikken gelijk bleven, en toeval verklaart dat niet" };
  return { licht: "oranje", normaal, kans, reden: "de conversies liggen onder een derde van het normale niveau, maar bij dit volume kan het nog toeval zijn: in de gaten houden" };
}

// ── Licht W: de spreiding van de waarde per conversie ───────────────────────

export interface WaardeMaand {
  maand: string;
  /** Waarde per conversie. */
  aov: number;
  conversies: number;
  id: string;
}

export interface WaardeLicht {
  licht: Licht;
  laag: WaardeMaand | null;
  hoog: WaardeMaand | null;
  /** Maanden ver onder de mediaan terwijl het aantal conversies normaal was. */
  diep: WaardeMaand[];
  /** Maanden met conversies maar een waarde van nul, terwijl andere maanden wel waarde hadden (ook onder de 15). */
  verdwenen: WaardeMaand[];
  /** Hoeveel maanden meetelden (minstens waardereeksMinConversies conversies). */
  telMaanden: number;
}

/**
 * De spreiding van de waarde per conversie over de maanden met minstens DREMPELS.waardereeksMinConversies conversies
 * (uitvoering van vraag 9). Rood als de hoogste meer dan DREMPELS.metingMaxVerhouding keer de laagste is, of als een maand
 * ver onder de mediaan viel bij een normaal aantal conversies. Met minder dan zes meetellende maanden: onbekend, nooit
 * groen.
 *
 * Eigenaar, vraag 9 (10 dec 2026): "NIET alleen maanden >= 15; kleine accounts moeten ook alarm geven als de conversies
 * praktisch verdwijnen". Voor de telling is dat het telalarm (verduidelijking 9). Voor de waarde geldt hetzelfde idee,
 * zonder drempel op het volume: een maand MET conversies waarin de waarde helemaal wegviel (nul), terwijl andere maanden
 * wel waarde hadden, maakt W rood, ook onder de 15 (`verdwenen`). Eigen afleiding: een waarde van nul bij conversies is
 * geen spreiding maar een meting die wegviel; daar is geen toevalstoets voor nodig. De spreidingsregel zelf (hoogste
 * gedeeld door laagste) blijft bij maanden van minstens 15: daaronder slaat hij in 39 tot 85% van de gezonde accounts
 * alarm (vragenlijst, vraag 9). Die lezing ligt bij de eigenaar ter bevestiging.
 */
export function waardeLicht(reeks: readonly WaardeMaand[]): WaardeLicht {
  const metConv = reeks.filter((r) => r.conversies > 0);
  const verdwenen = metConv.filter((r) => r.aov === 0 && metConv.some((x) => x !== r && x.aov > 0));
  const tel = reeks.filter((r) => r.conversies >= DREMPELS.waardereeksMinConversies);
  if (tel.length < 6) return { licht: verdwenen.length > 0 ? "rood" : "onbekend", laag: null, hoog: null, diep: [], verdwenen, telMaanden: tel.length };
  const laag = tel.reduce((a, b) => (b.aov < a.aov ? b : a));
  const hoog = tel.reduce((a, b) => (b.aov > a.aov ? b : a));
  const med = median(tel.map((r) => r.aov)) ?? 0;
  const convMed = median(tel.map((r) => r.conversies)) ?? 0;
  const diep = tel.filter((r) => r.aov < med * DREMPELS.metingMinDeelMediaan && convMed > 0 && Math.abs(r.conversies - convMed) / convMed <= DREMPELS.metingConversiesBand);
  const verhouding = laag.aov > 0 ? hoog.aov / laag.aov : Infinity;
  return { licht: verhouding > DREMPELS.metingMaxVerhouding || diep.length > 0 || verdwenen.length > 0 ? "rood" : "groen", laag, hoog, diep, verdwenen, telMaanden: tel.length };
}

// ── Samenstellen ────────────────────────────────────────────────────────────

/**
 * De twee lichten samen. Vraag 2 (C): W hoogstens oranje zolang de conversieacties niet bekend zijn. W is nooit beter
 * dan T bij een rode telling: de waarde is waarde gedeeld door telling (beslisboom meting, M15).
 */
export function stelLichtenSamen(v: { tel: Licht; waarde: Licht; actiesBekend: boolean; waardeTelt: boolean; waardeSchoon?: boolean }): MeetLichten {
  let waarde = v.waarde;
  if (!v.actiesBekend && waarde === "groen") waarde = "oranje";
  // Jury maandrun 18 december 2026, punt 6: komt de waarde schoon uit aankoopacties, dan is de ROAS waarde gedeeld door
  // KOSTEN en hangt hij niet aan de telling; een rode telling maakt de waarde dan niet rood (wel per conversie, en dat
  // verbiedt geen_conversieoordeel al). Zonder schone waarde: M15 zoals het was.
  if (v.tel === "rood" && !v.waardeSchoon) waarde = "rood";
  return { telling: v.tel, waarde, waardeTelt: v.waardeTelt, actiesBekend: v.actiesBekend, ...(v.waardeSchoon ? { waardeSchoon: true } : {}) };
}

/** De uitkomst van de meetdiagnose: het slechtste van de lichten die tellen (T altijd, W alleen als waardeTelt). */
export function uitkomstUitLichten(l: MeetLichten): DiagnoseUitkomst {
  const tellen = l.waardeTelt ? slechtste(l.telling, l.waarde) : l.telling;
  if (tellen === "rood") return "rood";
  // Een onbekende telling zonder rood: niet beoordeeld, tenzij er een oranje licht is (dan wel een oordeel).
  if (l.telling === "onbekend") return tellen === "oranje" ? "oranje" : "niet_beoordeeld";
  if (tellen === "groen") return "groen";
  // Oranje, of W onbekend bij een bekende telling: geen groen (GO7), wel een oordeel.
  return "oranje";
}

/**
 * De verboden en verplichtingen die uit de lichten volgen (vraag 1). T rood: geen enkel conversieoordeel. T niet rood en
 * W niet groen: ROAS alleen als richting over minstens drie maanden, geen waardebieden, geen budget weg op een lage
 * ROAS. De meting als eerste bevinding en geen samenvoegen alleen als de uitkomst rood is.
 */
export function meetgevolgen(l: MeetLichten): { verboden: PoortRegelId[]; verplicht: PoortRegelId[] } {
  const verboden: PoortRegelId[] = [];
  const verplicht: PoortRegelId[] = [];
  // Een rode telling met een SCHONE waarde (punt 6 van de jury van 18 december 2026): geen oordeel op de kolom Conversies,
  // wel op de ROAS (waarde gedeeld door kosten); de verboden op de waarde volgen dan het licht W zoals bij een goede telling.
  if (l.telling === "rood" && !(l.waardeSchoon && l.waarde !== "rood")) verboden.push("geen_conversieoordeel", "geen_roas_advies", "geen_waardebieden_advies", "geen_budget_weg_op_lage_roas");
  else if (l.telling === "rood") verboden.push("geen_conversieoordeel", ...(l.waarde !== "groen" ? ["geen_roas_per_maand", "geen_waardebieden_advies", "geen_budget_weg_op_lage_roas"] as const : []));
  else if (l.waarde !== "groen") verboden.push("geen_roas_per_maand", "geen_waardebieden_advies", "geen_budget_weg_op_lage_roas");
  if (uitkomstUitLichten(l) === "rood") {
    verboden.push("geen_samenvoegen_zonder_voorwaarde");
    verplicht.push("eerste_bevinding_is_meting");
  }
  return { verboden, verplicht };
}

/**
 * De lichten van de meetdiagnose; zonder het veld (een oudere diagnose) afgeleid uit de uitkomst. Zonder meetdiagnose:
 * beide onbekend.
 */
export function meetLichtenUit(diagnoses: readonly Diagnose[] | undefined): MeetLichten {
  const d = (diagnoses ?? []).find((x) => x.detector === "meting");
  if (d?.lichten) return d.lichten;
  const licht: Licht = !d || d.uitkomst === "niet_beoordeeld" ? "onbekend" : d.uitkomst;
  return { telling: licht, waarde: licht, waardeTelt: true, actiesBekend: false };
}

// ── Waarde schatten als indicatie (vraag 1) ─────────────────────────────────

export interface WaardeSchatting {
  /** Producten met conversies maal hun prijs (Shopping); null zonder productprijzen. */
  product: number | null;
  /** De omzet per conversie over de lange termijn maal de conversies; null zonder reeks. */
  langeTermijn: number | null;
  /** Altijd met het woord "indicatie": een schatting is geen meting. */
  tekst: string;
}

/**
 * Eigenaar, vraag 1 (10 dec 2026): bij een kapotte waarde mag de waarde geschat worden, als INDICATIE: de producten met
 * conversies maal hun prijs (Shopping), of de omzet per conversie over de lange termijn. Puur rekenwerk; de aanroeper
 * zet het als feit met "indicatie, geschat, geen meting" erbij.
 */
export function geschatteWaarde(v: { producten?: ReadonlyArray<{ conversies: number; prijs: number | null }> | null; waardeLang?: number | null; conversiesLang?: number | null; conversiesNu: number }): WaardeSchatting {
  const metPrijs = (v.producten ?? []).filter((p) => p.conversies > 0 && p.prijs !== null && p.prijs > 0);
  const product = metPrijs.length > 0 ? metPrijs.reduce((s, p) => s + p.conversies * (p.prijs ?? 0), 0) : null;
  const langeTermijn = v.waardeLang != null && v.conversiesLang != null && v.conversiesLang > 0 ? (v.waardeLang / v.conversiesLang) * v.conversiesNu : null;
  const wat = [product !== null ? "producten met conversies maal hun prijs" : "", langeTermijn !== null ? "de omzet per conversie over de lange termijn" : ""].filter(Boolean);
  return { product, langeTermijn, tekst: wat.length > 0 ? `Een indicatie, geschat uit ${wat.join(" en uit ")}: geen meting.` : "Geen indicatie te geven: geen productprijzen en geen lange reeks." };
}

// ── De meetfix in drie stappen (vraag 7) en de aanvullingen (vraag 21) ─────

const MEETOBJECT = "Conversiemeting (account)";

/** Een datum (YYYY-MM-DD) plus dagen. */
const plusDagen = (iso: string, dagen: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dagen);
  return d.toISOString().slice(0, 10);
};

/**
 * Eigenaar, vraag 7 (10 dec 2026), keuze C: wat kapot is, direct; een nieuwe actie direct als SECUNDAIR, twee weken naast
 * de oude, dan pas primair; in de piek pas na de piek. `naPiek` is de eerste dag na de piek (seizoensdiagnose) of null.
 * De eerste actie neemt de velden van de bestaande meetactie over (`basis`); het risico zegt "kan de leerfase starten".
 *
 * Uitzondering, akkoord eigenaar 17 december 2026: bij "telling gemengd" (de verkoopactie bestaat al en draagt de
 * waarde) vervallen stap 2 en 3 (geen nieuwe aankoopactie naast de oude); alleen de meetactie op de leads blijft.
 */
export function meetfixActies(basis: KandidaatActie, opts: {
  naPiek: string | null;
  vandaag: string;
  /**
   * Review r11, punt 6: de tekst van stap 1 (NU), alleen het herstel (de tag, "verkeerd ingesteld", de import). Wat
   * verandert welke acties primair tellen ("uit de kolom Conversies", leads en verkopen scheiden), hoort in stap 3, na de
   * piek: stap 1 draagt het risico "verandert niet welke acties primair tellen" en staat op "nu". Weggelaten: basis.ingreep.
   */
  herstelIngreep?: string;
  /** Wat stap 3 erbij doet (", en acties die geen aankoop zijn uit de kolom Conversies"). */
  primairAanvulling?: string;
}): KandidaatActie[] {
  const na = plusDagen(opts.vandaag, DREMPELS.meetfixNaastElkaarDagen);
  const primairWanneer = opts.naPiek
    ? `na de piek, vanaf ${opts.naPiek}, en na ${DREMPELS.meetfixNaastElkaarDagen} dagen naast de oude actie`
    : `na ${DREMPELS.meetfixNaastElkaarDagen} dagen naast de oude actie (vanaf ${na})`;
  return [
    { ...basis, ...(opts.herstelIngreep ? { ingreep: opts.herstelIngreep } : {}), wanneer: "nu", risico: "Laag: herstellen wat kapot is verandert niet welke acties primair tellen" },
    {
      ...basis,
      ingreep: "Een nieuwe leidende aankoopactie met de echte orderwaarde aanmaken als SECUNDAIRE actie, naast de huidige",
      waarom: "Een nieuwe actie telt eerst naast de oude mee, zodat te zien is of ze dezelfde aankopen telt voordat het bieden erop stuurt",
      verwachtEffect: "Twee weken vergelijking tussen de oude en de nieuwe actie; het bieden verandert nog niet",
      risico: "Laag: een secundaire actie stuurt het bieden niet",
      wanneer: "nu",
      conflicten: [],
      bijSucces: "Een actie die de verkopen met hun echte waarde telt, klaar om primair te zetten",
      bijMislukking: "De secundaire actie verwijderen; het bieden merkte er niets van",
    },
    {
      ...basis,
      ingreep: `De nieuwe actie primair zetten en de oude secundair, als ze twee weken dezelfde aankopen telde${opts.primairAanvulling ?? ""}`,
      waarom: "Pas na de vergelijking stuurt het bieden op de nieuwe actie",
      verwachtEffect: "Een kolom Conversies die verkopen met hun echte waarde telt",
      risico: "Een wijziging van de primaire acties kan de leerfase van slim bieden starten: buiten de piek doen",
      wanneer: primairWanneer,
    },
  ];
}

/**
 * De vragen bij de meetfix (pure regels):
 *   - Eigenaar, vraag 7 (10 dec 2026), C: "wat kapot is direct (tag, verkeerd ingesteld, uitsluiting van de kapotte
 *     periode)". De uitsluiting is een vraag, alleen als er slim geboden wordt (`slimBieden`) en de storing afgebakend is
 *     (`storing`: een bevestigde breuk of een telalarm in de focusmaand). Google: een gegevensuitsluiting laat slim bieden
 *     de dagen met een meetprobleem negeren (https://support.google.com/google-ads/answer/10370710). Review beslisbomen,
 *     punt 11.
 *   - Eigenaar, vraag 1 (10 dec 2026): is de telling kapot, dan echte of verwachte cijfers met de hand, "met de
 *     kanttekening dat handmatige data nooit 100% is". Een invoer daarvoor bestaat nog niet in Ctrl PPC: de vraag noemt de
 *     eigen administratie, niet een scherm (review beslisbomen, punt 20).
 */
export const UITSLUITING_VRAAG = "De meting was in een afgebakende periode kapot terwijl er slim geboden wordt: is een gegevensuitsluiting voor die dagen ingesteld, zodat het bieden niet leert van de dagen zonder (goede) conversies?";
export const HANDMATIG_VRAAG = "Tot de meting hersteld is: zijn er echte of verwachte cijfers uit de eigen administratie (orders, leads, omzet) om mee te rekenen? Handmatige cijfers zijn nooit 100% zeker, maar beter dan een kapotte telling.";
export function meetfixVragen(v: { tellingRood: boolean; storing: boolean; slimBieden: boolean }): string[] {
  return [...(v.storing && v.slimBieden ? [UITSLUITING_VRAAG] : []), ...(v.tellingRood ? [HANDMATIG_VRAAG] : [])];
}

/**
 * Eigenaar, vraag 21 (10 dec 2026), keuze A: Enhanced Conversions, consent mode en meten via de eigen server veranderen
 * het licht niet; ze worden een actie NA het herstel. De servervraag alleen bij verkeer uit de EER (`eer`: true; null of
 * false: geen vraag). De retourvraag altijd voorzichtig en zonder drempel (bijna geen account meldt retouren terug).
 */
export function meetaanvullingen(v: { enhancedConversions: boolean | null; eer: boolean | null; ordersOfShopping: boolean; bewijs: string[] }): { acties: KandidaatActie[]; vragen: string[] } {
  const acties: KandidaatActie[] = [];
  const vragen: string[] = [];
  if (v.enhancedConversions === false) {
    acties.push({
      object: MEETOBJECT,
      ingreep: "Enhanced Conversions aanzetten voor de leidende aankoopactie",
      waarom: "Zonder Enhanced Conversions mist de meting een deel van de conversies (cookies, apparaten)",
      verwachtEffect: "Een vollediger telling; het meetlicht hangt er niet van af",
      risico: "Laag: het telt aanvullend, het bieden ziet iets meer conversies",
      wanneer: "na het herstel van de meting",
      laag: "meting",
      waaromNuZo: "Bevestigd (klantfeit): Enhanced Conversions staat niet aan",
      conflicten: ["Niet tegelijk met het herstel van de acties: dan is niet te zien wat welk verschil maakte"],
      bijSucces: "Meer van de echte conversies in de kolom Conversies",
      bijMislukking: "Weer uitzetten; de telling valt terug naar wat ze was",
      bewijs: v.bewijs,
      wie: "Bureau, met de klant",
    });
  }
  if (v.eer === true) vragen.push("Een groot deel van het verkeer komt uit de EER: staat consent mode goed ingesteld, en is meten via de eigen server (server-side tagging) een optie?");
  if (v.ordersOfShopping) vragen.push("Worden retouren teruggemeld aan Google Ads? Bijna geen account doet dat en technisch is het lastig; het telt alleen bij een groot aandeel retouren.");
  return { acties, vragen };
}
