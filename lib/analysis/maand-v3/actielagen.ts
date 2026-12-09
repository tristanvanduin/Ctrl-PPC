// De LAGEN van ingrijpen in de maandanalyse (blok C2; gouden standaard, regel R1).
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// De specialist grijpt in in een vaste volgorde: eerst de meting, dan de feed (bij Shopping of
// PMax), dan doelgroepen en remarketing, en pas daarna de structuur; het opruimen van uitsluitingen
// en zoektermen gaat daar los naast ("Zeker omdat het nu loopt wil ik niet de hele structuur
// omgooien met de kans dat ik het sloop"). De actietabel van de maandrun van 8 december had die
// volgorde niet: de stapacties kwamen in de volgorde van de synthese, en een samenvoegen of een
// budgetverschuiving kon boven de meetfix staan.
//
// Daarom krijgt elke actie een laag. Vier lagen vormen de KETEN (meting, feed, doelgroepen,
// structuur): een actie uit een latere laag komt nooit boven een open actie uit een eerdere laag. Alleen
// de structuur krijgt "na actie N" als voorwaarde: de specialist zet feed en remarketing op "snel" en de
// structuur op "pas na de rest" (v15). Drie lagen staan ERNAAST (hygiëne, bijsturing, evaluatie): ze
// wachten niet op de keten en houden de keten niet op, maar komen in de tabel na de meting en de
// doelgroepen en vóór de structuur ("structuur pas na de rest").
//
// "Bijsturing" (bod, budget, apparaat, schema) noemt de specialist niet in zijn volgorde. Het staat
// hier ernaast, niet in de keten: wat bij een rode meting niet mag (sturen op ROAS, opschalen op de
// leadkolom), regelen de verboden van de diagnoses al. Open vraag aan de specialist (overzicht
// hoofdstuk 7, vraag 2): hoort bijsturing bij een rode meting ook ná de meetfix?
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__blok_c_regels_test.ts.

import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import { opsomming } from "@/lib/util/tekst";
import { samenvoegActie } from "@/lib/analysis/actiepoort";

export type ActieLaag = "meting" | "feed" | "doelgroepen" | "structuur" | "hygiene" | "bijsturing" | "evaluatie";

/** De keten van ingrijpen, in volgorde (R1). */
export const KETEN: readonly ActieLaag[] = ["meting", "feed", "doelgroepen", "structuur"];

/**
 * De plaats in de actietabel: de keten in volgorde, de lagen ernaast tussen de doelgroepen en de
 * structuur (de specialist: uitsluitingen "snel", structuur "pas na de rest").
 */
export const LAAG_RANG: Record<ActieLaag, number> = {
  meting: 0, feed: 1, doelgroepen: 2, hygiene: 3, bijsturing: 3, evaluatie: 3, structuur: 4,
};

export const LAAG_NAAM: Record<ActieLaag, string> = {
  meting: "meting", feed: "feed", doelgroepen: "doelgroepen en remarketing", structuur: "structuur",
  hygiene: "hygiëne (ernaast)", bijsturing: "bod en budget (ernaast)", evaluatie: "evaluatie (ernaast)",
};

export const inKeten = (laag: ActieLaag): boolean => KETEN.includes(laag);

// De herkenning van een stapactie uit de modeltekst. De volgorde telt: "conversieacties nalopen voor
// de remarketinglijst" is meting, "remarketing dynamisch maken met de feed" is doelgroepen (de feed
// is daar het middel, niet het onderwerp).
const METING = /\bconversie-?(?:acties?|meting|tracking|tag|waarde|doel(?:en)?)\b|\btracking\b|\btag(?:ging|s)?\b|\bGTM\b|tag ?manager|\bGA4\b|enhanced conversions|verbeterde conversies|offline (?:conversie|import)\w*|\bmeet(?:fix|audit|probleem|instelling\w*)\b|\bmeting\b/i;
const DOELGROEPEN = /\bremarketing\w*|\bretarget\w*|\bdoelgroep\w*|\bRLSA\b|\baudience\w*|\bklantenlijst\w*|\bperformance max\b|\bPMax\b|\bdemand gen\b/i;
// "Titels" alleen bij producten of de feed: "herschrijf de titels van de RSA's" is advertentietekst
// (review C-a, punt 6).
const FEED = /\bfeed\w*|\bmerchant\b|\bproduct(?:data|titel\w*|groep\w*|status|type\w*)\b|\bGTIN\b|\bMPN\b|custom label\w*|aangepaste label\w*|\bbucket\w*|\blabeli[sz]er\b/i;
const TITELS_VAN_PRODUCTEN = /\btitels?\b[^.;]*\b(?:product\w*|feed|shopping|artikel\w*)\b|\b(?:product\w*|feed|shopping|artikel\w*)\b[^.;]*\btitels?\b/i;
const STRUCTUUR_OVERIG = /\bsplits\w*|\bherstructur\w*|\bcampagnestructuur\b|\bnieuwe campagne\b|\bportfolio\w*/i;
const EVALUATIE = /\bevalu\w*/i;
const BIJSTURING = /\b\w*budget\w*|\bbid\w*|\bbod\b|\bboden\b|\bbied\w*|\bbod(?:aanpassing|verlaging|verhoging)\w*|\bt-?cpa\b|\bt-?roas\b|\bdoel-?(?:cpa|roas)\b|\bcpc\b|\bmobiel\w*|\bdesktop\b|\bapparaat\w*|\b(?:advertentie)?schema\b|\bschaal\b|\bopschal\w*|\bafschal\w*/i;
// Het werkwoord dat een campagne aan of uit zet of afschaalt: dat is bijsturing, ook als de campagne
// "Remarketing #2" heet (T05: pauzeren is geen remarketingopbouw). Met producten als object is het feed
// (0-verkoop naar een eigen bucket, C5), met zoekwoorden of zoektermen hygiëne.
const AAN_UIT = /^(?:pauzeer\w*|stop\w*|onderbreek\w*|beëindig\w*|zet\s+(?:\w+\s+){0,4}(?:uit|stil|op\s+pauze)\b|schakel\s+(?:\w+\s+){0,4}uit\b|schaal\s+(?:\w+\s+){0,4}af\b)/i;
// Een afbouw met het werkwoord ACHTERAAN of midden in de zin, zoals Nederlands het vaak zet: "Remarketing #2
// pauzeren", "Remarketing Nu afschalen tot de meting klopt", "Budget van Remarketing Nu verlagen". AAN_UIT
// ziet alleen een werkwoord vooraan, en zonder deze regel viel zo'n zin via DOELGROEPEN ("Remarketing") in
// de laag doelgroepen en dekte hij de opbouw af (review C-b, punt 1). Een ontkende afbouw ("verbreden in
// plaats van pauzeren", "niet stoppen") telt niet: AFBOUW_ONTKEND haalt die eerst weg.
const AFBOUW = /\bpauzeer\w*|\bpauzeren\b|\bstop(?:pen|t)?\b|\bafschal\w*|\bafbouw\w*|\buit(?:zetten|schakelen)\b|\bonderbre(?:ken|ek)\b|\bbeëindig\w*|\bbudget\w*\b[^.;]*\b(?:verlag\w*|omlaag|naar\s+(?:€\s*|\$\s*)?0\b)|\bverlaag\w*\b[^.;]*\bbudget\w*/i;
const AFBOUW_ONTKEND = /\b(?:in\s+plaats\s+van|i\.?p\.?v\.?|niet|zonder|nooit|geen)\s+(?:\w+\s+){0,3}?(?:te\s+)?(?:pauzer\w*|pauzeer\w*|stop\w*|afschal\w*|afbouw\w*|uitzet\w*|uitschakel\w*|verlag\w*|verlaag\w*)/gi;

/** Bouwt deze handeling iets af (pauzeren, stoppen, afschalen, budget omlaag), waar het werkwoord ook staat? */
export function isAfbouw(handeling: string): boolean {
  const kern = kernVanHandeling(handeling).replace(AFBOUW_ONTKEND, " ");
  return AAN_UIT.test(kern) || AFBOUW.test(kern);
}

const PRODUCTOBJECT = /\bproduct\w*|\bartikel\w*|\bSKU'?s?\b/i;
const ZOEKOBJECT = /\bzoekwoord\w*|\bzoekterm\w*|\bkeywords?\b|\bsearch terms?\b/i;

// Een voorwaarde zegt wanneer, niet wat: die telt niet mee voor de laag. Achteraan ("zodra de meting
// klopt", "pas na de feed", "tot de tracking hersteld is"), vooraan ("Zodra de meting klopt: voeg Alfa
// en Beta samen") en een kanttekening ("; let op de meting"). Alleen de eerste zinsnede telt: de rest is
// toelichting (review C-a, punt 6).
const VOORWAARDE_VOORAAN = /^\s*(?:zodra|nadat|mits|wanneer|als|pas\s+(?:als|na|wanneer|nadat)|na|op\s+voorwaarde)\b[^:,]*[:,]\s*/i;
const VOORWAARDE_ACHTERAAN = /\b(?:zodra|nadat|mits|pas\s+(?:als|na|wanneer|nadat)|op\s+voorwaarde)\b.*$|\bna\s+(?:de\s+|het\s+)?(?:meting|meetfix|meetaudit|feed|actie\s*\d)\b.*$|\btot\s+(?:de\s+|het\s+)?(?:meting|meetfix|tracking|conversiemeting|feed)\b.*$|,?\s*\blet\s+op\b.*$/i;
const EERSTE_ZINSNEDE = /[;]|\.\s+|\s+[-–]\s+/;

/** De handeling zonder voorwaarde en zonder toelichting: wat er gebeurt. */
export function kernVanHandeling(tekst: string): string {
  const zonderVooraan = tekst.replace(VOORWAARDE_VOORAAN, "");
  return (zonderVooraan.split(EERSTE_ZINSNEDE)[0] ?? zonderVooraan).replace(VOORWAARDE_ACHTERAAN, "").trim();
}

/**
 * De laag van een handeling uit de stappen; wat nergens onder valt, is hygiëne. Het object (de
 * campagne) telt alleen als de handeling zelf niets plaatst.
 */
export function laagVoorHandeling(tekst: string, object = ""): ActieLaag {
  if (object === MEETOBJECT || /conversiemeting/i.test(object)) return "meting";
  const handeling = kernVanHandeling(tekst);
  if (METING.test(handeling)) return "meting";
  if (samenvoegActie(handeling)) return "structuur";
  if (isAfbouw(handeling)) return PRODUCTOBJECT.test(handeling) ? "feed" : ZOEKOBJECT.test(handeling) ? "hygiene" : "bijsturing";
  if (DOELGROEPEN.test(handeling)) return "doelgroepen";
  if (FEED.test(handeling) || TITELS_VAN_PRODUCTEN.test(handeling)) return "feed";
  if (STRUCTUUR_OVERIG.test(handeling)) return "structuur";
  if (EVALUATIE.test(handeling)) return "evaluatie";
  if (BIJSTURING.test(handeling)) return "bijsturing";
  if (DOELGROEPEN.test(object)) return "doelgroepen";
  return "hygiene";
}

/**
 * Sorteert acties op hun laag, stabiel (binnen een laag blijft de volgorde van de aanroeper: de keuze
 * van de synthese, dan de detectoren). Daarna komt geen actie uit een latere ketenlaag boven een
 * actie uit een eerdere.
 */
export function sorteerOpLaag<T extends { laag: ActieLaag }>(acties: readonly T[]): T[] {
  return acties.map((a, i) => ({ a, i })).sort((x, y) => LAAG_RANG[x.a.laag] - LAAG_RANG[y.a.laag] || x.i - y.i).map((x) => x.a);
}

/**
 * De voorwaarde "na actie N" voor een STRUCTUURactie na een eerdere ketenactie in dezelfde tabel (nummers
 * vanaf 1). Null voor elke andere laag: de specialist zet feed en remarketing op "snel" en alleen de
 * structuur op "pas na de rest" (gouden standaard v15, de actietabel). Voor feed en doelgroepen geldt
 * alleen de volgorde in de tabel, geen wachttijd (review C-a, punt 7).
 */
export function naActie<T extends { laag: ActieLaag }>(acties: readonly T[], index: number): string | null {
  const laag = acties[index].laag;
  if (laag !== "structuur") return null;
  const eerder = acties.map((a, i) => ({ a, i })).filter((x) => x.i < index && inKeten(x.a.laag) && LAAG_RANG[x.a.laag] < LAAG_RANG[laag]);
  if (eerder.length === 0) return null;
  const nummers = eerder.map((x) => x.i + 1);
  const lagen = [...new Set(eerder.map((x) => LAAG_NAAM[x.a.laag]))];
  return `na actie ${opsomming(nummers.map(String))} (${lagen.join(", ")})`;
}
