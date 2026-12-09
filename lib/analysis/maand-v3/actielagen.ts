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
// structuur): een actie uit een latere laag komt nooit boven een open actie uit een eerdere laag, en
// krijgt "na actie N" als voorwaarde. Drie lagen staan ERNAAST (hygiëne, bijsturing, evaluatie): ze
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
const FEED = /\bfeed\w*|\bmerchant\b|\bproduct(?:data|titel\w*|groep\w*|status|type\w*)\b|\btitels?\b|\bGTIN\b|\bMPN\b|custom label\w*|aangepaste label\w*|\bbucket\w*|\blabeli[sz]er\b/i;
const STRUCTUUR = /\bsamenvoeg\w*|\bsamen\s+te\s+voegen\b|\bvoeg\w*\s+(?:\w+\s+){0,4}samen\b|\bbundel\w*|\bconsolid\w*|\bsplits\w*|\bherstructur\w*|\bcampagnestructuur\b|\bnieuwe campagne\b|\bportfolio\w*|\bmerge\b/i;
const EVALUATIE = /\bevalu\w*/i;
const BIJSTURING = /\b\w*budget\w*|\bbid\w*|\bbod\b|\bboden\b|\bbied\w*|\bbod(?:aanpassing|verlaging|verhoging)\w*|\bt-?cpa\b|\bt-?roas\b|\bdoel-?(?:cpa|roas)\b|\bcpc\b|\bmobiel\w*|\bdesktop\b|\bapparaat\w*|\b(?:advertentie)?schema\b|\bschaal\b|\bopschal\w*|\bafschal\w*/i;

// Een voorwaarde achteraan ("zodra de meting klopt", "pas na de feed") zegt wanneer, niet wat: die telt
// niet mee voor de laag. "Voeg Alfa en Beta samen zodra de meting klopt" is structuur.
const VOORWAARDE_ACHTERAAN = /\b(?:zodra|nadat|mits|pas\s+(?:als|na|wanneer|nadat)|op\s+voorwaarde)\b.*$|\bna\s+(?:de\s+|het\s+)?(?:meting|meetfix|meetaudit|feed|actie\s*\d)\b.*$/i;

/** De laag van een handeling uit de stappen; wat nergens onder valt, is hygiëne. */
export function laagVoorHandeling(tekst: string, object = ""): ActieLaag {
  if (object === MEETOBJECT || /conversiemeting/i.test(object)) return "meting";
  const handeling = tekst.replace(VOORWAARDE_ACHTERAAN, "");
  if (METING.test(handeling)) return "meting";
  if (DOELGROEPEN.test(handeling) || DOELGROEPEN.test(object)) return "doelgroepen";
  if (FEED.test(handeling)) return "feed";
  if (STRUCTUUR.test(handeling)) return "structuur";
  if (EVALUATIE.test(handeling)) return "evaluatie";
  if (BIJSTURING.test(handeling)) return "bijsturing";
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
 * De voorwaarde "na actie N" voor een actie uit de keten na een eerdere ketenactie in dezelfde tabel
 * (nummers vanaf 1). Null als er geen eerdere ketenactie is, of de actie zelf ernaast staat.
 */
export function naActie<T extends { laag: ActieLaag }>(acties: readonly T[], index: number): string | null {
  const laag = acties[index].laag;
  if (!inKeten(laag)) return null;
  const eerder = acties.map((a, i) => ({ a, i })).filter((x) => x.i < index && inKeten(x.a.laag) && LAAG_RANG[x.a.laag] < LAAG_RANG[laag]);
  if (eerder.length === 0) return null;
  const nummers = eerder.map((x) => x.i + 1);
  const lagen = [...new Set(eerder.map((x) => LAAG_NAAM[x.a.laag]))];
  return `na actie ${opsomming(nummers.map(String))} (${lagen.join(", ")})`;
}
