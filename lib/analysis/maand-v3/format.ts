// HET FORMAT van de maandanalyse (blok B2; ontwerp fase 1, onderdeel 4): bovenaan een samenvatting
// van hooguit tien regels en 3 tot 5 acties in een vaste vorm (campagne, ingreep, waarom, verwacht
// effect, risico, wanneer, wie), daarna wat we nu bewust niet doen, de vragen aan de klant, wat we
// niet konden zien, en de diagnoses; de stappen staan eronder als bijlage.
//
// ── WAAROM ──────────────────────────────────────────────────────────────────
//
// In de run van 8 december stond de belangrijkste informatie verspreid over dertien stappen en vijf
// herhalingen (Recommendations, Tasks, Route-to-task, Hypotheses, Execution detail), zonder wanneer of
// risico, en de twee grootste verliesposten (35% van de kosten) stonden nergens (#40, jury 4.10). Wat
// de code zeker weet (de diagnoses, de verliesposten, de aannames), staat nu bovenaan, uit code; de
// acties komen uit de stapacties die de synthese koos (lib/analysis/maand-aanbevelingen.ts), aangevuld
// met de kandidaat-acties van de detectoren als er minder dan drie zijn, of als de meting rood is en
// geen actie haar noemt.
//
// Het staat tussen de merktekens van berekendBovenaan (lib/analysis/maandrapport.ts). De samenvatting,
// de diagnoses, de vragen en "wat we niet doen" zijn code. De actietabel is dat NIET helemaal: ingreep,
// verwacht effect en risico van een rij uit de stapacties komen uit de modeltekst van die stap. De
// evaluatieset ziet die tekst toch: hij staat ook in de stap zelf, in de bijlage buiten de merktekens.
//
// ── BLOK C (gouden standaard) ────────────────────────────────────────────────
//
//   C2   de acties staan in lagen (actielagen.ts): meting, feed, doelgroepen, structuur, met hygiëne,
//        bijsturing en evaluatie ernaast. Een actie uit een latere ketenlaag komt nooit boven een
//        actie uit een eerdere; alleen de structuur krijgt "na actie N" bij Wanneer ("pas na de rest").
//        Bij het aanvullen gaan de zetten van nu vóór een opbouw met een openstaande voorwaarde.
//   C9   hooguit zes vragen (kiesVragen): de eerste meetvragen, de doelvraag zolang er geen doel is,
//        de vaste vragen (marge, orderwaarde, verkoopkanalen, structuur, titels; diagnose.ts,
//        vasteKlantvragen), dan de rest. Wat niet past, staat in de bijlage.
//   C10  een verboden actie (lib/analysis/actiepoort.ts, verbodenActie) komt niet in de tabel maar
//        onder "Wat we nu bewust niet doen", met de reden.
//   C11  per actie: waarom het nu zo is, conflicten, effect bij succes en bij mislukking, in de
//        bijlage "de acties uitgewerkt" (niet in de tabel op pagina 1).
//   C14  hooguit twee hoofddiagnoses in de samenvatting (de meting eerst, dan de structuur; bij een
//        rode meting alleen de structuur als tweede, NAAST_RODE_METING); een
//        bijzaak (optimalisatiescore, QS, custom labels, uitsluitingen, ongebruikte producten) heeft
//        geen detector in HOOFD_DETECTOREN en wordt dus nooit hoofddiagnose.
//   C1   een rode structuurdiagnose (de tweede hoofddiagnose) krijgt haar bundel als actie, in de laag
//        structuur, met "na actie N" en de voorwaarde uit de detector.
//   C3   een afbouw van remarketing (pauzeren, afschalen) staat nooit alleen: de opbouw van de detector
//        komt erbij, en een afbouw op dezelfde campagne telt niet als opbouw.
//
// Zuiver en zonder IO. Getest in lib/analysis/maand-v3/__format_test.ts en __blok_c_regels_test.ts.

import { zinTegenCode, type Codecijfers } from "./stapzinnen";
import { KLANTVERSIE_KOP_RAPPORT, MAX_SAMENVATTING_REGELS, STAP_ZONDER_VASTSTELLING } from "@/lib/analysis/maandrapport";
import { MEETOBJECT } from "@/lib/analysis/maand-aanbevelingen";
import { uitgesteldeAfspraak, verbodenActie, zodraAfspraak } from "@/lib/analysis/actiepoort";
import type { FinalSopRecommendation } from "@/lib/analysis/monthly-structured";
import { vulVerwijzingenIn } from "./feit-render";
import { maandTekst, type FeitenBlad } from "./feitenblad";
import type { Diagnose, KandidaatActie, MeetLichten, PoortRegelId } from "./diagnose-types";
import { meetLichtenUit } from "./meting-lichten";
import { VRAAG_VERDWENEN_KERN } from "./detectoren-blok-c-data";
import { BASIS_AANKOPEN, BASIS_AANKOOP_ROAS, BASIS_AANKOOP_WAARDE, BASIS_YOY_GELIJKE_DEFINITIE } from "./diagnose-feiten";
import { maandPlus } from "@/lib/eval/cijfercontrole";
import { formatBedrag } from "@/lib/format/bedrag";
import { CATCH_VRAAG_KERN } from "./detector-catch";
import { genoemdeCampagnes, isPortfolio, keurBiedOverstap, stapOverOpSlimBieden, strengsteBand } from "./biedlat";
import { begrensBudgetVerhoging, budgetOmhoogBesluit, verhoogtBudget, LEERFASE_BIJ_GROTE_STAP, stapRisico, stapUitTekst, type BudgetRendement } from "./budgetlat";
import { DREMPELS } from "./drempels";
import { DOELVRAAG, DOELVRAGEN, UITKOMST_LABEL } from "./diagnose";
import { diagnoseVoorLaag, legLangsEigenRegels, stapzinMetStap, wanneerVolgtStand, zonderNamen } from "./actieregels";
import { toetsActieOpStand, type AccountStand } from "./accountstand";
import { AUTO_APPLY_OBJECT } from "./detectoren-sync-stand";
import { inKeten, isAfbouw, LAAG_NAAM, LAAG_RANG, laagVoorHandeling, naActie, sorteerOpLaag, wachtOpMeetfix, type ActieLaag } from "./actielagen";
import { GOOGLE_KLANT_ID_BRON } from "@/lib/tenancy/google-klant-id";
import { AFSCHALEN } from "./detectoren-rendement";
import { ONTBREEKT_PATROON } from "@/lib/sync/volledigheid";
import { heleZinnenTot } from "@/lib/util/tekst";
import type { LopendeMaand } from "./lopende-maand";

export const ACTIES_KOP = "## Acties";
export const VRAGEN_KOP = "## Vragen aan de klant";
export const NIET_GEZIEN_KOP = "## Wat we niet konden zien";
export const DIAGNOSES_KOP = "## Bijlage: diagnoses uit de data";
export const UITGEWERKT_KOP = "## Bijlage: de acties uitgewerkt";
export const STAPPEN_KOP = "## Bijlage: de stappen";
/**
 * Ronde 3 (presentatie): de kop van het korte stappendeel in het KLANTdocument. De lange stappenbijlage (Engelse koppen,
 * "Thread", "null", dubbele taken; ~390 regels op 11 december) staat sindsdien in het technische deel (sectie
 * "technisch"), niet meer in het document dat de klant leest.
 */
export const STAPPEN_KORT_KOP = "## Per stap in het kort";
export const MIN_ACTIES = 3;
export const MAX_ACTIES = 5;
/** C14: twee hoofddiagnoses mogen ("tracking kapot én grote fragmentatie"), niet meer. */
export const MAX_HOOFDDIAGNOSES = 2;
/** Hooguit zes vragen aan de klant (lessen C9, "maximaal 6 vragen"). */
export const MAX_VRAGEN = 6;
/** De klantversie bovenaan (jury maandrun 12 december 2026, punt 10): hoogstens vijf regels samenvatting, zes "bewust niet". */
export const MAX_KLANT_SAMENVATTING = 5;
export const MAX_NIET_DOEN = 6;

export interface Actierij {
  campagne: string;
  ingreep: string;
  waarom: string;
  verwachtEffect: string;
  risico: string;
  wanneer: string;
  /** Wie het doet: het bureau, of het bureau met de klant (conversieacties, CRM, doel). */
  wie: string;
  /** "stap 7" of "diagnose D3": waar de actie vandaan komt (bijlage). */
  bron: string;
  /** C2: de laag van ingrijpen. */
  laag: ActieLaag;
  /** C11: waarom het nu zo is (feit of vraag), conflicten, effect bij succes en bij mislukking. */
  waaromNuZo: string;
  conflicten: string[];
  bijSucces: string;
  bijMislukking: string;
  /**
   * De actie in één klantzin van hooguit KLANTKORT_MAX tekens, voor "Wat we gaan doen" (jury maandrun 19 december 2026,
   * punt 3: twee van de drie acties waren daar alleen "de ingreep staat volledig in de actietabel"). Weggelaten: de code
   * maakt hem uit de ingreep (klantKortVan), en valt nooit terug op een verwijzing naar de tabel.
   */
  klantKort?: string;
  /**
   * Gaat bij het afkappen niet verloren (de meting, een beschermde of voorrangsactie uit kiesActies). Gezet door kiesActies;
   * metStilstand (lopende-maand.ts) laat bij het afkappen eerst een rij zonder deze vlag vallen (review ronde 12).
   */
  beschermd?: boolean;
}

/** Een actie die de actiepoort als verboden actie weigerde (C10), met de reden. */
export interface GeweigerdeActie {
  actie: string;
  object: string | null;
  regel: string;
  reden: string;
}

/**
 * C11: waarom het nu zo is, als de stap en de detector het niet zeggen. Dan verwijst de bijlage naar
 * de vraag aan de klant die het beantwoordt, maar alleen als die vraag er ook staat; anders staat er
 * eerlijk dat het niet genoemd is (review C-a, punt 10: een vaste zin per laag "zie de vragen" verwees
 * naar vragen die er niet waren, en vulde het veld voor elke actie van het model).
 */
const WAAROM_VRAAG: Partial<Record<ActieLaag, RegExp>> = {
  meting: /conversieacties/i,
  feed: /producttitels|productfeed|feed/i,
  structuur: /verdeeld|splitsing/i,
};
export const WAAROM_NIET_GENOEMD = "niet genoemd: de stap geeft geen reden en de data zegt het niet";

/** De tekst voor "waarom het nu zo is": het veld zelf, of een verwijzing naar een gestelde vraag. */
export function waaromNuTekst(r: Pick<Actierij, "laag" | "waaromNuZo"> & Partial<Pick<Actierij, "waarom" | "bron">>, vragen: readonly string[]): string {
  if (r.waaromNuZo.trim()) return r.waaromNuZo;
  const re = WAAROM_VRAAG[r.laag];
  const i = re ? vragen.findIndex((q) => re.test(q)) : -1;
  if (i >= 0) return `onbekend; zie vraag ${i + 1} aan de klant`;
  // Jury maandrun 18 december 2026, verbeterpunt 5: een actie die een diagnose aandroeg, heeft haar reden in die diagnose;
  // "de data zegt het niet" was daar onwaar. Alleen een modelactie zonder enige reden houdt de eerlijke zin.
  if (r.bron?.startsWith("diagnose") && r.waarom?.trim()) return `Uit de diagnose: ${r.waarom.trim()}`;
  return WAAROM_NIET_GENOEMD;
}

export const WIE_BUREAU = "Bureau";
export const WIE_MET_KLANT = "Bureau, met de klant";

type Aanbeveling = FinalSopRecommendation & { bronstap?: number };

/** Wacht deze kandidaat op een voorwaarde die nu nog niet vervuld is ("zodra de meting groen is")? */
const OPENSTAANDE_VOORWAARDE = /^\s*(?:zodra|pas\s+(?:als|na|wanneer|nadat)|nadat|als\s+(?:de\s+)?(?:meting|feed))\b/i;
export const wachtOpVoorwaarde = (k: Pick<KandidaatActie, "wanneer">): boolean => OPENSTAANDE_VOORWAARDE.test(k.wanneer);

const ERNST: Record<Diagnose["uitkomst"], number> = { rood: 0, oranje: 1, groen: 2, niet_beoordeeld: 3 };
/** Hooguit ongeveer `max` tekens, nooit midden in een zin en nooit met "…" (heleZinnenTot; jury 19 december 2026, punt 3). */
export const kort = (t: string, max = 160): string => heleZinnenTot(t, max);
// Jury maandrun 17 december 2026, verbeterpunt 10: een "|" in een campagnenaam ESCAPEN, niet vervangen: "Shopping / IMG"
// is in Google Ads niet terug te vinden. In een markdowntabel (GFM) toont "\|" een gewone "|".
const pijp = (t: string) => t.replace(/\\?\|/g, "\\|");
const cel = (t: string) => pijp(kort(nlProcent(t), 260));
// De ingreep en het moment worden nooit afgekapt: "eerst per…" midden in een woord liet de lezer raden wat de actie was
// (jury maandrun 11 december 2026, punt i). Liever een lange cel dan een halve actie.
const celHeel = (t: string) => pijp(t.replace(/\s+/g, " ").trim());
const eersteZin = (t: string) => (t.split(/(?<=[.!?])\s+/)[0] ?? t).trim();
const gelijk = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** De diagnose die het best uitlegt waarom een actie op dit object nodig is. */
function diagnoseVoor(object: string, diagnoses: readonly Diagnose[]): Diagnose | null {
  const meting = object === MEETOBJECT || /conversiemeting/i.test(object);
  const kandidaten = diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld" && d.uitkomst !== "groen"
    && (meting ? d.detector === "meting" : (d.campagnes ?? []).some((c) => gelijk(c, object))));
  return [...kandidaten].sort((a, b) => ERNST[a.uitkomst] - ERNST[b.uitkomst])[0] ?? null;
}

// Waardebieden en ROAS-doelen bij een rode meting (A-01, A-06): die actie stuurt op een getal dat niet klopt.
const WAARDEBIEDEN = /\b(?:t\s?roas|doel-?roas|roas-?doel|target roas|maximali[sz]e conversion value|max\.? conversiewaarde|waardebieden|value-based bidding)\b/i;
// Sturen op ROAS zonder waardebieden: "stuur op ROAS", "verhoog de ROAS naar".
const ROAS_STUREN = /\b(?:stuur|sturen|optimali[sz]e(?:er|ren))\s+op\s+(?:de\s+)?roas\b|\b(?:verhoog|verlaag|verbeter)\s+(?:de\s+)?roas\b/i;
// Een ROAS-richting over minstens drie maanden (vraag 1: bij een kapotte waarde mag ROAS alleen zo).
const DRIE_MAANDEN = /\b(?:drie|vier|vijf|zes|twaalf|[3-9]|1[0-2])\s+(?:volle\s+)?maanden\b|\bkwartaal\b/i;
// C6b: de overstap naar slim bieden wordt per campagne gekeurd (biedlat.ts, keurBiedOverstap; specialist 8c, eigenaar
// vraag 3, 4 en 13). De herkenning van de handeling staat daar (één huis).
// Opschalen (A-13): budget omhoog, meer budget, opschalen.
const OPSCHALEN = /\b(?:verhoog|verhogen|ophogen|verdubbel\w*)\s+(?:\w+\s+){0,3}(?:dag)?budget|\b(?:dag)?budget\s+(?:\w+\s+){0,2}(?:verhogen|verhoogd|ophogen|omhoog|verdubbelen)|\bopschal\w*|\bschaal\s+\w*\s*op\b|\bmeer\s+budget\b|\bincrease\s+(?:the\s+)?budget|\bscale\s+up\b/i;
/** Een opschaling (budget omhoog, meer budget, opschalen): ook voor de kansen (kansen.ts, kansVervalt). */
export const isOpschaling = (t: string): boolean => OPSCHALEN.test(t);

/**
 * De campagnes (kleine letters) waarop geen budgetkans mag staan door de actiekeuze zelf (jury maandrun 19 december 2026,
 * punt 5): een actie op de campagne bevriest haar twee weken (de meetregel: niets anders wijzigen, anders is het effect niet
 * te scheiden; een meetactie die de campagne alleen noemt niet), en een opschaling die de keuze schrapte, komt niet als kans
 * terug. Met de reden. Zuiver.
 */
export function budgetKansBlokkades(keuze: Pick<ActieKeuze, "rijen" | "geschrapt">): Map<string, string> {
  const uit = new Map<string, string>();
  keuze.rijen.forEach((r, i) => {
    if (r.laag === "meting") return;
    for (const c of r.campagne.split(/\s+\+\s+/)) {
      const k = c.trim().toLowerCase();
      if (k && !uit.has(k)) uit.set(k, `actie ${i + 1} wijzigt deze campagne; daarna twee weken niets anders, anders is het effect niet te meten`);
    }
  });
  for (const g of keuze.geschrapt ?? []) {
    const k = g.object.trim().toLowerCase();
    if (k && isOpschaling(g.handeling) && !uit.has(k)) uit.set(k, `de actiekeuze schrapte de opschaling van deze campagne (${g.reden})`);
  }
  return uit;
}

/** De datum na de piek ("30 december 2026") als de focusmaand een piek is; "de piek" zonder datum; null zonder piek. */
export function naPiekUitDiagnoses(diagnoses: readonly Diagnose[]): string | null {
  if (!diagnoses.some((d) => d.gevolgen.verboden.includes("geen_strategiewissel_in_piek"))) return null;
  return /vanaf (.+)$/.exec(diagnoses.flatMap((d) => d.gevolgen.kandidaatActies).map((k) => k.wanneer).find((w) => /^na de piek, vanaf /.test(w)) ?? "")?.[1] ?? "de piek";
}

export interface ActieKeuze {
  rijen: Actierij[];
  /** Wat er met elke aanbeveling en kandidaat gebeurde (bijlage). */
  lot: string[];
  /** C10: verboden acties die niet in de tabel komen, voor "Wat we nu bewust niet doen". */
  geweigerd: GeweigerdeActie[];
  /** Vragen die een geweigerde biedoverstap oproept (vraag 4: haalt het account dertig per maand op dezelfde acties?). */
  vragen?: string[];
  /**
   * De aanbevelingen die de keuze schrapte ("weg" in het lot), met object en handeling (jury 19 december 2026, punt 5): een
   * kans mag niet terugbrengen wat de keuze schrapte (een budgetkans op een campagne waarvan de opschaling weg moest).
   */
  geschrapt?: Array<{ object: string; handeling: string; reden: string }>;
}

// Wat een remarketingactie tot OPBOUW maakt (C3, T05): breder, dynamisch, RLSA, lijsten met productkijkers of
// winkelwagens. Een afbouw (pauzeren, afschalen, budget omlaag) is het nooit, ook niet met "lijst" erin.
const OPBOUW = /\bverbre\w*|\bbreder\b|\buitbrei\w*|\bopbouw\w*|\bbouw\w*\s+(?:\w+\s+){0,4}op\b|\bdynamisch\w*|\bRLSA\b|\blijst\w*|\bproductkijker\w*|\bwinkelwagen\w*|\bklantenlijst\w*|\bfeed\w*/i;
export const bouwtOp = (ingreep: string): boolean => !isAfbouw(ingreep) && OPBOUW.test(ingreep);

// ── De hefboom van een ingreep (jury maandrun 19 december 2026, verbeterpunt 2) ──────────────────────────────────────
//
// Twee teksten op hetzelfde object zijn dezelfde ingreep als ze aan dezelfde knop zitten (budget, bod, prioriteit, doel,
// pauze, uitsluiting, label of assetgroep, conversieactie, doelgroep, advertentie). Dan wint de regel van de detector van de
// modeltekst (ingreep, voorwaarde, risico en evaluatie), en dekt de ene de andere. Op een van de accounts bleef de modeltekst
// "Zet de campagneprioriteit van Hoog naar Laag" staan naast de Catch-regel "Bevestigen of de opzet bewust is; zo niet ...",
// en kreeg ze het moment van de regel ("na de bevestiging") zonder de voorwaarde; op een ander stond een verhoging van 50% in één stap
// waar de regel "in stappen van hooguit 20%" zei, en dekte een doelgroepactie de merkactie omdat ze dezelfde campagne noemde.

const HEFBOMEN: ReadonlyArray<readonly [string, RegExp]> = [
  ["budget", /\b(?:dag)?budget(?!verlies)\w*/i],
  ["prioriteit", /prioriteit/i],
  ["doel", /\bt-?roas\b|\bt-?cpa\b|\bdoel-?(?:roas|cpa)\b|\b(?:roas|cpa)-?doel\w*|\bbiedstrategie\w*|\btarget[- ](?:roas|cpa)\b/i],
  ["bod", /\bbod\b|\w*bodaanpassing\w*|\bbiedingen\b|\bbied(?!strategie)\w*|\bcpc\b|\bondergrens\b/i],
  ["pauze", /\bpauzeer\w*|\bpauzeren\b|\bheractiveer\w*/i],
  ["uitsluiting", /\buitsluit\w*|\bsluit\b[^.;]*\buit\b|\bnegative\w*|\bnegatie\w*|\bexclu\w*/i],
  ["label", /\bcustom[\s_-]*label\w*|\baangepast\w*\s+label\w*|\bproductgroep\w*|\bassetgroep\w*|\basset\s*groups?\b/i],
  ["conversie", /\bconversieactie\w*|\bprimair\w*|\bsecundair\w*|\bconversiedoel\w*|\bcampagnedoel\w*/i],
  ["doelgroep", /\bdoelgroep\w*|\baudience\w*|\bklantenlijst\w*|\bremarketinglijst\w*|\bRLSA\b/i],
  ["advertentie", /\badvertentie(?!groep)\w*|\bRSA\b|\bkoppen\b|\bheadlines?\b/i],
];
/** Het instructiedeel van een ingreep: zonder de reden ("om ...", "zodat ...", "ter ..."). */
const zonderReden = (t: string) => t.split(/\s(?:om|zodat|ter|omdat|want|aangezien)\s/i)[0];
/** De hefbomen die een ingreep raakt. Zuiver. */
export function hefboomVan(t: string): Set<string> {
  const deel = zonderReden(t);
  return new Set(HEFBOMEN.filter(([, re]) => re.test(deel)).map(([naam]) => naam));
}
/**
 * Zitten twee ingrepen aan dezelfde knop? true: een gedeelde hefboom; false: allebei een hefboom, maar geen gedeelde; null:
 * een van beide noemt geen herkenbare hefboom (dan weet de code het niet). Zuiver.
 */
export function zelfdeHefboom(a: string, b: string): boolean | null {
  const x = hefboomVan(a), y = hefboomVan(b);
  if (x.size === 0 || y.size === 0) return null;
  return [...x].some((h) => y.has(h));
}

/**
 * De 3 tot 5 acties: eerst de aanbevelingen uit de stapacties (de synthese koos ze), dan de
 * kandidaat-acties van de detectoren, op laag. Een kandidaat uit de laag meting gaat altijd mee als
 * geen aanbeveling haar al dekt; een onbesproken verliespost gaat mee als er ruimte is. Daarna staan
 * ze in de volgorde van de lagen (C2), met "na actie N" bij de structuur, en de conflicten
 * die de code ziet (C11).
 */
/**
 * De campagnen die volgens de wijzigingsdiagnose net nieuw zijn of weer aan zijn gezet (recent.nieuweCampagnes, en een
 * eigen wijziging "nieuw: ..." of "status ... naar aan"). Zuiver.
 */
export function recentAangezet(diagnoses: readonly Diagnose[]): string[] {
  const w = diagnoses.filter((d) => d.detector === "wijzigingen" && d.recent);
  return [...new Set([
    ...w.flatMap((d) => d.recent?.nieuweCampagnes ?? []),
    ...w.flatMap((d) => (d.recent?.perCampagne ?? []).filter((p) => p.soorten.some((x) => /^nieuw: |\bnaar aan\b/.test(x))).map((p) => p.campagne)),
  ])];
}

export function kiesActies(opts: {
  aanbevelingen: readonly Aanbeveling[];
  diagnoses: readonly Diagnose[];
  onbesprokenVerliesposten?: readonly string[];
  /**
   * De stand van het account (accountstand.ts; jury maandrun 18 december 2026, verbeterpunt 1): een actie die niet klopt
   * met wat er staat (doel al gelijk, campagne uit of zonder kosten, al secundair, eigen merk uitsluiten) gaat weg of wordt
   * herschreven. Weggelaten: geen toets op de stand.
   */
  stand?: AccountStand | null;
  /**
   * De tekst van de stappen na de cijferpoort (conclusie en verhaal), voor de reden van een actie zonder diagnose
   * (verbeterpunt 5). Gegeven: een actie zonder diagnose en zonder stapzin over haar object komt niet in de tabel.
   * Weggelaten: de oude terugval ("Advies uit stap N").
   */
  stapteksten?: ReadonlyArray<{ stepNumber: number; tekst: string }>;
  /**
   * Het rendement per campagne voor een budget omhoog (jury maandrun 19 december 2026, verbeterpunt 2): break-even (ROAS) en per
   * campagne haar eigen ROAS in de focusmaand en in de lopende maand. Weggelaten: geen toets op het rendement (wel de stapgrootte).
   */
  rendement?: { breakEven: number | null; perCampagne: (naam: string) => BudgetRendement | null; lopendGeladen: boolean; lopendTot?: string | null } | null;
  /** Is dit (id of titel, kleine letters) een product uit de productrijen? Voor het product van een productactie (actieregels.ts). */
  productBekend?: (sleutel: string) => boolean;
}): ActieKeuze {
  const lot: string[] = [];
  const geweigerd: GeweigerdeActie[] = [];
  const geschrapt: NonNullable<ActieKeuze["geschrapt"]> = [];
  const metingRood = opts.diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood");
  const verboden = new Set(opts.diagnoses.flatMap((d) => d.gevolgen.verboden));
  // Klantfeiten: de afspraken met de klant (diagnose "afspraken"). Een verboden ingreep gaat weg, een uitgestelde
  // komt alleen met "zodra ..." in de tabel.
  const afspraken = opts.diagnoses.flatMap((d) => d.afspraken ?? []);
  // A-13: campagnes met budgetverlies maar zonder kans om op te schalen (de diagnose "geen kans").
  const geenKans = opts.diagnoses.filter((d) => d.detector === "budget" && d.regel === "A-13" && d.uitkomst === "groen").flatMap((d) => d.campagnes ?? []);
  // BP-01: de campagnes op het budgetplafond.
  const plafond = opts.diagnoses.filter((d) => d.regel === "BP-01").flatMap((d) => d.campagnes ?? []);
  const geenRoas = metingRood || verboden.has("geen_roas_advies") || verboden.has("geen_roas_per_maand") || verboden.has("geen_roas_als_rendement");
  // De lat per campagne (biedlat.ts) en de meetlichten; de piek uit de seizoensdiagnose (A-11).
  const bieden = opts.diagnoses.find((d) => d.detector === "bieden");
  const lichten = meetLichtenUit(opts.diagnoses);
  const naPiek = naPiekUitDiagnoses(opts.diagnoses);
  const biedVragen: string[] = [];
  const rijen: Actierij[] = [];
  // De campagnenamen die de diagnoses kennen: voor merk met generiek en de labelstrategie (actiepoort, vraag 16 en 17).
  const campagneNamen = [...new Set([...opts.diagnoses.flatMap((d) => d.campagnes ?? []), ...(bieden?.biedbanden ?? []).map((b) => b.campagne)])];
  const campagneType = (naam: string) => opts.stand?.campagnes.find((c) => gelijk(c.naam, naam))?.type || null;
  // Review r11, punt 3: wat net nieuw is of weer aan is gezet (de wijzigingsdiagnose), heeft nog geen kosten in de focusmaand.
  const recentAan = recentAangezet(opts.diagnoses);
  for (const a0 of opts.aanbevelingen) {
    const weg0 = (reden: string) => { lot.push(`"${kort(a0.handeling, 80)}" (${a0.object}): weg, ${reden}`); geschrapt.push({ object: a0.object, handeling: a0.handeling, reden }); };
    // Jury maandrun 18 december 2026, verbeterpunt 1: eerst de stand van het account.
    const stand = toetsActieOpStand({ campagne: a0.object, ingreep: a0.handeling }, opts.stand, { recentAan });
    if (stand.soort === "weg") { weg0(`de stand van het account (${stand.regel}): ${stand.reden}`); continue; }
    if (stand.soort === "door" && stand.notitie) lot.push(`"${kort(a0.handeling, 80)}" (${a0.object}): blijft, ${stand.notitie}`);
    if (stand.soort === "herschreven") lot.push(`"${kort(a0.handeling, 80)}" (${a0.object}): herschreven (${stand.regel}): ${stand.reden}`);
    const a: Aanbeveling = stand.soort === "herschreven" ? { ...a0, handeling: stand.ingreep } : a0;
    const weg = (reden: string) => { lot.push(`"${kort(a.handeling, 80)}" (${a.object}): weg, ${reden}`); geschrapt.push({ object: a.object, handeling: a.handeling, reden }); };
    // C10: een verboden actie, ook als ze niet door de actiepoort van de stapacties ging (oude opbouw).
    const verbod = verbodenActie(a.handeling, { metingRood, afspraken, object: a.object, lageRoasGeenBewijs: verboden.has("geen_budget_weg_op_lage_roas"), campagneNamen });
    if (verbod) { weg(`verboden actie (${verbod.regel})`); geweigerd.push({ actie: a.handeling, object: a.object, regel: verbod.regel, reden: verbod.reden }); continue; }
    // Jury maandrun 18 december 2026, punt 4 (BP-01): het budget is de grens en het rendement ligt boven break-even; dan geen
    // "beperk verdere schaal" of budgetverlaging op een campagne op het plafond of op het hele account.
    // Review van 19 december 2026, punt 13: alleen op een campagne op het plafond of op het hele account; een assetgroep, een
    // advertentiegroep of een andere campagne valt er niet onder.
    if (verboden.has("geen_afschalen_op_budgetplafond") && AFSCHALEN.test(a.handeling) && (plafond.some((c) => gelijk(c, a.object)) || OP_ACCOUNTNIVEAU.test(a.object ?? ""))) {
      weg("afschalen terwijl het budget de grens is en het rendement boven break-even ligt (BP-01: geen_afschalen_op_budgetplafond)");
      geweigerd.push({ actie: a.handeling, object: a.object, regel: "BP-01", reden: "In deze maand was het budget de grens (de campagnes gaven hun hele dagbudget uit) en lag het rendement boven break-even: afschalen op grond van deze maand kost rendabele verkopen." });
      continue;
    }
    if (geenRoas && WAARDEBIEDEN.test(a.handeling)) { weg(metingRood ? "waardebieden terwijl de meting rood is (A-01)" : "waardebieden terwijl ROAS hier geen rendement is (L-01)"); continue; }
    // Het verbod zelf, niet alleen via de rode meting: een diagnose die het zet, wordt ook gehoord als de
    // meting groen is (review C-c, punt 2).
    if (verboden.has("geen_waardebieden_advies") && WAARDEBIEDEN.test(a.handeling)) { weg("waardebieden terwijl een diagnose dat verbiedt (geen_waardebieden_advies)"); continue; }
    // Specialist 8c en eigenaar, vraag 4 (10 dec 2026): de overstap per CAMPAGNE tegen haar band, niet meer voor het hele
    // account. Zonder biedendiagnose met banden: het oude accountverbod.
    let biedRisico: string | null = null;
    let biedWanneer: string | null = null;
    if (stapOverOpSlimBieden(a.handeling) || isPortfolio(a.handeling)) {
      if (bieden && (bieden.biedbanden || bieden.accountPerMaand !== undefined)) {
        // De band van de campagne die de handeling noemt: het object als dat een campagne met een band is, anders de
        // genoemde campagnes (langste naam eerst, "Brand" niet binnen "Brand Exact"), en bij meerdere de strengste band
        // (review correctheid, punt 11).
        const bandNamen = (bieden.biedbanden ?? []).map((b) => b.campagne);
        const genoemd = genoemdeCampagnes(a.handeling, bandNamen);
        const opObject = bieden.biedbanden?.find((b) => gelijk(b.campagne, a.object));
        const band = opObject?.band ?? strengsteBand((bieden.biedbanden ?? []).filter((b) => genoemd.includes(b.campagne)).map((b) => b.band));
        const k = keurBiedOverstap({
          handeling: a.handeling, band, accountPerMaand: bieden.accountPerMaand ?? null, lichten, zelfdeActies: bieden.zelfdeActies ?? null, grootDeelOnder: verboden.has("geen_slim_bieden_zonder_volume"), naPiek,
          genoemd: [...new Set([...(opObject ? [opObject.campagne] : []), ...genoemd])], portfolioGroepen: bieden.portfolioGroepen ?? null,
        });
        if (k.uitkomst === "weg") { weg(`overstap naar slim bieden: ${k.reden} (geen_slim_bieden_zonder_volume)`); if (k.vraag) biedVragen.push(k.vraag); continue; }
        biedRisico = k.risico ?? null;
        biedWanneer = k.wanneer ?? null;
        if (k.uitkomst === "door_met_risico") lot.push(`"${kort(a.handeling, 80)}" (${a.object}): door, met risico (${k.reden})`);
      } else if (verboden.has("geen_slim_bieden_zonder_volume") && stapOverOpSlimBieden(a.handeling)) { weg("overstap naar slim bieden terwijl de campagnes geen dertig conversies per maand halen (A-06: geen_slim_bieden_zonder_volume)"); continue; }
    }
    // Vraag 1: bij een kapotte waarde (geen_roas_per_maand, telling niet rood) mag ROAS als RICHTING over minstens drie
    // maanden; alleen dan gaat een handeling die dat venster noemt door (review correctheid, punt 16).
    const roasRichting = !metingRood && !verboden.has("geen_roas_advies") && !verboden.has("geen_roas_als_rendement") && verboden.has("geen_roas_per_maand") && DRIE_MAANDEN.test(a.handeling);
    if (geenRoas && ROAS_STUREN.test(a.handeling) && !roasRichting) { weg(metingRood ? `sturen op ROAS terwijl de meting rood is (A-01: ${verboden.has("geen_roas_advies") ? "geen_roas_advies" : "geen_roas_per_maand"})` : verboden.has("geen_roas_per_maand") ? "sturen op ROAS terwijl de waardemeting niet betrouwbaar is (A-01: geen_roas_per_maand)" : "sturen op ROAS bij leads (L-01: geen_roas_als_rendement)"); continue; }
    if (OPSCHALEN.test(a.handeling)) {
      if (geenKans.some((c) => gelijk(c, a.object))) { weg("opschalen op een campagne zonder kans om op te schalen (A-13)"); continue; }
      if (verboden.has("geen_opschalen_op_leadkolom")) { weg("opschalen op de kolom Conversies terwijl die leads telt (A-13, L-01: geen_opschalen_op_leadkolom)"); continue; }
    }
    // Vraag 12 (8d): een budget- of doelstap van meer dan 20% mag, met de zin dat hij een leerfase kan geven (review
    // beslisbomen, punt 14).
    const stapPct = stapUitTekst(a.handeling);
    const stapZin = stapPct !== null && stapRisico(100, 100 + stapPct) ? `Let op: ${LEERFASE_BIJ_GROTE_STAP}.` : null;
    const d = diagnoseVoor(a.object, opts.diagnoses);
    const k = d?.gevolgen.kandidaatActies.find((x) => gelijk(x.object, a.object));
    // De laag volgt de handeling ("voeg samen" is structuur, ook op een verliespost); alleen wat de tekst
    // niet plaatst (hygiëne, de rest), krijgt de laag van de kandidaat van de diagnose.
    const eigenLaag = laagVoorHandeling(a.handeling, a.object);
    const laag = eigenLaag === "hygiene" && k ? k.laag : eigenLaag;
    // C11: de velden van de kandidaat alleen als het dezelfde soort ingreep is (dezelfde laag). "Pauzeer
    // Alfa" van het model is niet de ontleding van de verliespost Alfa die de detector voorstelde.
    const hefboomK = k ? zelfdeHefboom(a.handeling, k.ingreep) : null;
    const zelfde = k && k.laag === laag && hefboomK !== false ? k : undefined;
    // Jury maandrun 19 december 2026, verbeterpunt 2: zit de modeltekst aan DEZELFDE knop als de regel van de diagnose op dit
    // object, dan wint de regel: zijn ingreep (met de voorwaarde), zijn risico, zijn moment en zijn evaluatie. De modeltekst
    // staat in de bijlage (Keuze van de acties), niet in de tabel.
    // De knop beslist, niet de laag: de laag van de modeltekst leest ook de campagnenaam ("... PMax ..."), de knop niet.
    const regel = k && d && hefboomK === true && k.ingreep.trim() !== a.handeling.trim() ? k : undefined;
    if (regel && d) lot.push(`"${eersteZin(a.handeling)}" (${a.object}): de regel van ${d.id} wint (ingreep, voorwaarde, risico en evaluatie)`);
    // Waarom: de diagnose die bij de LAAG van deze actie hoort (actieregels.ts). Op 11 december kregen vier van de vijf
    // acties "versnipperd" als reden, ook een doelgroep- en een productactie, omdat de structuurdiagnose hun campagne noemde.
    const dWaarom = diagnoseVoorLaag(a.object, laag, opts.diagnoses);
    // Verbeterpunt 5 (jury 18 december): zonder diagnose de zin uit de stap die het object noemt, met een getal; zonder die
    // ook niet: geen reden, dus geen actie ("Advies uit de stappen" of "de data zegt het niet" is geen reden).
    // Zonder bronstap (review r11, punt 1): in alle stappen.
    const gevonden = !dWaarom && opts.stapteksten ? stapzinMetStap(a.object, a.handeling, a.bronstap, opts.stapteksten) : null;
    const stapzin = gevonden?.zin ?? null;
    if (regel && d) {
      rijen.push({
        laag: regel.laag, waaromNuZo: regel.waaromNuZo, conflicten: [...regel.conflicten], bijSucces: regel.bijSucces, bijMislukking: regel.bijMislukking,
        campagne: a.object, ingreep: regel.ingreep, waarom: d.label, verwachtEffect: regel.verwachtEffect, risico: regel.risico,
        wanneer: ((u) => (u ? zodraAfspraak(u) : regel.wanneer))(uitgesteldeAfspraak(regel.ingreep, a.object, afspraken)),
        wie: regel.wie ?? WIE_BUREAU, bron: a.bronstap ? `stap ${a.bronstap}, ${d.id}` : d.id,
      });
      continue;
    }
    if (opts.stapteksten && !dWaarom && !stapzin && !zelfde?.waaromNuZo) { weg("geen reden: geen diagnose voor deze laag en geen zin met een getal over dit object in de stappen"); continue; }
    rijen.push({
      laag,
      waaromNuZo: zelfde?.waaromNuZo || (gevonden ? `Stap ${gevonden.stap}: ${gevonden.zin}` : dWaarom && opts.stapteksten ? `Uit de diagnose ${dWaarom.id}: ${dWaarom.label}` : ""),
      conflicten: [...(zelfde?.conflicten ?? [])],
      bijSucces: a.doel || zelfde?.bijSucces || "",
      // De beslisregel van de stap is de terugweg ("Als X niet verbetert, dan terugdraaien").
      bijMislukking: a.beslisregel || zelfde?.bijMislukking || "",
      campagne: a.object,
      ingreep: a.handeling,
      // Zonder diagnose: waar het advies vandaan komt, niet de beslisregel ("Als X niet verbetert ..." is geen reden).
      waarom: dWaarom ? dWaarom.label : stapzin ?? (a.bronstap ? `Advies uit stap ${a.bronstap}; de onderbouwing staat in die stap (bijlage)` : "Advies uit de stappen; de onderbouwing staat in de bijlage"),
      verwachtEffect: a.doel,
      risico: [a.risico, biedRisico, stapZin].filter(Boolean).join(" ") || a.risico,
      // Een uitgestelde afspraak bepaalt het "wanneer" altijd, ook als het model een eigen voorwaarde noemde (review C-d, punt 7).
      // Daarna vraag 6 (B): extra budget, een nieuwe campagne of een biedstrategie op conversies wacht bij een rode meting op
      // de meetfix, ook als het model "deze maand" schreef (review beslisbomen, punt 5).
      // Het moment van de kandidaat alleen als die aan dezelfde knop zit (of de knop niet te herkennen is): op een van de
      // accounts kreeg een productactie "na controle van de lopende maand" van de budgetregel op dezelfde campagne.
      wanneer: ((u) => (u ? zodraAfspraak(u) : biedWanneer ?? wachtOpMeetfix(a.handeling, metingRood) ?? (hefboomK !== false ? k?.wanneer : undefined) ?? alsMoment(eersteZin(a.voorwaarde))))(uitgesteldeAfspraak(a.handeling, a.object, afspraken)),
      wie: a.object === MEETOBJECT || /conversiemeting/i.test(a.object) ? WIE_MET_KLANT : WIE_BUREAU,
      bron: a.bronstap ? `stap ${a.bronstap}${d ? `, ${d.id}` : ""}` : d ? d.id : "stapacties",
    });
  }
  // Jury maandrun 17 december 2026, verbeterpunt 10: dezelfde ingreep op hetzelfde object staat er één keer (acties 2 en 4
  // waren allebei "verwijder de uitsluiting 'office chair'" in dezelfde campagne).
  {
    const o = ontdubbelActies(rijen);
    rijen.splice(0, rijen.length, ...o.rijen);
    lot.push(...o.lot);
  }
  // En opruimwerk (hygiëne) krijgt een risico en een terugweg die bij opruimwerk passen, geen "een test kost budget".
  for (let i = 0; i < rijen.length; i++) rijen[i] = metHygieneTeksten(rijen[i]);
  // Bij het aanvullen gaan de zetten van nu vóór een opbouw met een openstaande voorwaarde ("zodra de
  // meting groen is"): anders neemt PMax de plek van het ontleden van een verliespost (review C-a, punt 8).
  const kandidaten = opts.diagnoses
    .flatMap((d) => d.gevolgen.kandidaatActies.map((k) => ({ d, k })))
    .sort((x, y) => Number(wachtOpVoorwaarde(x.k)) - Number(wachtOpVoorwaarde(y.k)) || LAAG_RANG[x.k.laag] - LAAG_RANG[y.k.laag]);
  // Een opbouw in de laag doelgroepen (remarketing verbreden, C3) dekt alleen een rij die zelf opbouwt:
  // "Remarketing #2 pauzeren" op dezelfde campagne is afbouw, geen opbouw (T05), ook als een zin met het
  // werkwoord achteraan ooit weer in de laag doelgroepen belandt (review C-b, punt 1).
  // Jury maandrun 19 december 2026, verbeterpunt 2: dezelfde campagne is niet genoeg. Een rij dekt een kandidaat alleen als
  // ze in dezelfde laag staat, uit dezelfde detector komt (haar reden is het label van een diagnose van die detector) of aan
  // dezelfde knop zit: op een van de accounts dekte een doelgroepactie de merkactie (merkverkeer in Performance Max), omdat
  // beide de grootste Performance Max-campagne noemden, en viel de merkactie zonder regel weg.
  const kandidaatDetector = new Map<KandidaatActie, Diagnose["detector"]>(opts.diagnoses.flatMap((d) => d.gevolgen.kandidaatActies.map((k) => [k, d.detector] as const)));
  const detectorVan = (r: Actierij) => opts.diagnoses.find((x) => x.label === r.waarom)?.detector ?? null;
  const dektRij = (r: Actierij, k: KandidaatActie, det: Diagnose["detector"] | null) =>
    // Een opbouw van remarketing (C3) wordt gedekt door elke opbouw op dezelfde campagne: één opbouw is genoeg, wat de knop ook is.
    (gelijk(r.campagne, k.object) && k.laag === "doelgroepen" && r.laag === "doelgroepen" && bouwtOp(r.ingreep))
    || (gelijk(r.campagne, k.object) && k.laag !== "doelgroepen"
      // Laag en detector tellen niet als de knoppen verschillen: een modelrij in de laag hygiëne krijgt de laag van de
      // kandidaat op haar campagne (zie hierboven), en daarmee ook een reden uit diens detector; "uitsluitingen toevoegen"
      // dekte zo de Catch-regel (bod of prioriteit).
      && zelfdeHefboom(r.ingreep, k.ingreep) !== false
      && (r.laag === k.laag || (!!det && detectorVan(r) === det) || zelfdeHefboom(r.ingreep, k.ingreep) === true))
    || (k.object.startsWith("Conversiemeting") && /conversiemeting/i.test(r.campagne))
    || (k.object === AUTO_APPLY_OBJECT && /\bauto-?apply\b|automatisch toegepaste aanbeveling/i.test(r.ingreep));
  const dekker = (k: KandidaatActie, d?: Diagnose) => rijen.find((r) => dektRij(r, k, d?.detector ?? kandidaatDetector.get(k) ?? null)) ?? null;
  const gedekt = (k: KandidaatActie, d?: Diagnose) => !!dekker(k, d);
  // Elke kandidaat die niet in de tabel komt, krijgt een regel in de bijlage (Keuze van de acties), één keer.
  const behandeld = new Set<KandidaatActie>();
  const lotGedekt = (d: Diagnose, k: KandidaatActie) => {
    if (behandeld.has(k)) return;
    behandeld.add(k);
    const r = dekker(k, d);
    const regel = r ? `${d.id} "${k.object}": niet apart opgenomen, gedekt door "${kort(r.ingreep, 80)}" (${r.campagne})` : "";
    if (r && r.ingreep !== k.ingreep && !lot.includes(regel)) lot.push(regel);
  };
  // Een verplichte actie (de meting, de opbouw van C3, de bundel van een rode structuur) gaat niet verloren
  // aan het maximum: bij vijf acties vervangt zij de zwakste rij BUITEN de keten (bijsturing, hygiëne of
  // evaluatie die niet zelf verplicht is), de laatst toegevoegde eerst. Zonder deze regel viel bij vijf de
  // structuur na het sorteren weg en bleef "Verlaag het bod op mobiel" staan (review C-b, punt 5).
  const beschermd = new Set<Actierij>();
  // Jury maandrun 19 december 2026, verbeterpunt 2: een modelrij zonder diagnose (geen D-reden, niet uit een detector) gaat als
  // eerste opzij voor een verplichte kandidaat; pas daarna de zwakste rij buiten de keten.
  const zonderDiagnose = (r: Actierij) => !r.bron.startsWith("diagnose") && !opts.diagnoses.some((x) => x.label === r.waarom || new RegExp(`\\b${x.id}\\b`).test(r.bron));
  const maakRuimte = (voor: string): boolean => {
    if (rijen.length < MAX_ACTIES) return true;
    // Opruimwerk (hygiëne) gaat eerst, dan een evaluatie, dan bijsturing; binnen een laag de laatst toegevoegde.
    const opzij = [...rijen.keys()].reverse().filter((i) => !inKeten(rijen[i].laag) && !beschermd.has(rijen[i]) && zonderDiagnose(rijen[i]))
      .sort((x, y) => ["hygiene", "evaluatie", "bijsturing"].indexOf(rijen[x].laag) - ["hygiene", "evaluatie", "bijsturing"].indexOf(rijen[y].laag));
    for (const i of opzij.slice(0, 1)) {
      const r = rijen[i];
      rijen.splice(i, 1);
      lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): vervangen door ${voor}, al ${MAX_ACTIES} acties (een actie zonder diagnose gaat eerst opzij)`);
      return true;
    }
    for (let i = rijen.length - 1; i >= 0; i--) {
      const r = rijen[i];
      if (inKeten(r.laag) || beschermd.has(r)) continue;
      rijen.splice(i, 1);
      lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): vervangen door ${voor}, al ${MAX_ACTIES} acties (laag ${LAAG_NAAM[r.laag]})`);
      return true;
    }
    return false;
  };
  const naarRij = (d: Diagnose, k: KandidaatActie): Actierij => ({
    campagne: k.object, ingreep: k.ingreep, waarom: d.label, verwachtEffect: k.verwachtEffect, risico: k.risico, wanneer: k.wanneer, wie: k.wie ?? WIE_BUREAU, bron: `diagnose ${d.id}`,
    laag: k.laag, waaromNuZo: k.waaromNuZo, conflicten: [...k.conflicten], bijSucces: k.bijSucces, bijMislukking: k.bijMislukking,
    ...(k.klantKort ? { klantKort: k.klantKort } : {}),
  });
  // De meting eerst, ook als de stappen haar niet als actie gaven (A-01: eerste bevinding is de meting).
  for (const { d, k } of kandidaten.filter((x) => x.k.laag === "meting")) {
    if (gedekt(k, d)) { lotGedekt(d, k); continue; }
    behandeld.add(k);
    maakRuimte(`de meting (${d.id})`);
    const rij = naarRij(d, k);
    beschermd.add(rij);
    rijen.unshift(rij);
    lot.push(`${d.id} "${k.object}": toegevoegd bovenaan (laag meting)`);
  }
  // Jury maandrun 17 december 2026, verbeterpunt 5: een vastgesteld mechanisme (de Catch-opzet) staat altijd in de tabel,
  // direct na de meting: in de top drie, niet als aanvulling achteraan of in de overloop.
  const voorrang = new Set<Actierij>();
  for (const { d, k } of kandidaten.filter((x) => x.k.voorrang)) {
    behandeld.add(k);
    if (gedekt(k, d)) {
      for (let i = 0; i < rijen.length; i++) {
        if (!gelijk(rijen[i].campagne, k.object)) continue;
        // Jury maandrun 18 december 2026 (actie 2 op een van de accounts): de modeltekst zei "of pauzeer deze campagnes" met
        // "Minder spend op wat niet rendeert", terwijl het mechanisme het herstel van de vertoningen van de hoofdcampagnes
        // is. Raakt de modelrij dezelfde knop (prioriteit, bod, pauzeren), dan de tekst van de detector.
        // Jury maandrun 19 december 2026: "campagneprioriteit" (zonder woordgrens voor "prioriteit") viel erbuiten.
        if (d.catchOpzet && rijen[i].ingreep !== k.ingreep && (zelfdeHefboom(rijen[i].ingreep, k.ingreep) === true || /prioriteit|\bbod\b|\bbied\w*|\bpauzeer\w*|\bpauzeren\b/i.test(rijen[i].ingreep))) {
          lot.push(`"${kort(rijen[i].ingreep, 80)}" (${rijen[i].campagne}): de tekst van de Catch-diagnose (${d.id}): herstel van de vertoningen van de hoofdcampagnes, geen pauze`);
          rijen[i] = { ...rijen[i], ingreep: k.ingreep, waarom: d.label, verwachtEffect: k.verwachtEffect, risico: k.risico, wanneer: k.wanneer, laag: k.laag, waaromNuZo: k.waaromNuZo, bijSucces: k.bijSucces, bijMislukking: k.bijMislukking, wie: k.wie ?? rijen[i].wie, bron: `${rijen[i].bron}, ${d.id}`, klantKort: k.klantKort };
        }
        voorrang.add(rijen[i]); beschermd.add(rijen[i]);
      }
      continue;
    }
    if (!maakRuimte(`een vastgesteld mechanisme (${d.id})`)) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties in de keten`); continue; }
    const rij = naarRij(d, k);
    beschermd.add(rij);
    voorrang.add(rij);
    rijen.push(rij);
    lot.push(`${d.id} "${k.object}": toegevoegd met voorrang (vastgesteld mechanisme)`);
  }
  // Jury maandrun 18 december 2026, verbeterpunt 5: een beschermde kandidaat (Auto-Apply uit) gaat niet verloren aan het
  // maximum; bij vijf vervangt hij de zwakste rij buiten de keten, zoals de meting.
  for (const { d, k } of kandidaten.filter((x) => x.k.beschermd && !x.k.voorrang && x.k.laag !== "meting")) {
    behandeld.add(k);
    if (gedekt(k, d)) { for (const r of rijen) if (gelijk(r.campagne, k.object) || (k.object === AUTO_APPLY_OBJECT && /\bauto-?apply\b|automatisch toegepaste aanbeveling/i.test(r.ingreep))) beschermd.add(r); continue; }
    if (!maakRuimte(`een beschermde actie (${d.id})`)) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties in de keten`); continue; }
    const rij = naarRij(d, k);
    beschermd.add(rij);
    rijen.push(rij);
    lot.push(`${d.id} "${k.object}": toegevoegd (beschermd)`);
  }
  // C3 (R13, T05): pauzeren of afschalen is nooit de enige remarketingactie. Staat er een afbouw van een
  // remarketingcampagne in de tabel, dan komt de opbouw erbij, ook boven het minimum en bij vijf in plaats
  // van een rij buiten de keten (maakRuimte); de afbouw zelf blijft staan, want juist het paar telt.
  for (const { d, k } of kandidaten.filter((x) => x.d.detector === "remarketing" && x.k.laag === "doelgroepen")) {
    if (gedekt(k, d)) { lotGedekt(d, k); continue; }
    const afbouwRijen = rijen.filter((r) => (r.laag === "bijsturing" || isAfbouw(r.ingreep)) && (gelijk(r.campagne, k.object) || (d.campagnes ?? []).some((c) => gelijk(c, r.campagne)) || /\bremarketing\w*|\bretarget\w*/i.test(`${r.campagne} ${r.ingreep}`)));
    const afbouw = afbouwRijen.length > 0;
    for (const r of afbouwRijen) beschermd.add(r);
    if (!afbouw) continue;
    behandeld.add(k);
    if (!maakRuimte(`de opbouw van remarketing (${d.id})`)) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties in de keten`); continue; }
    const rij = naarRij(d, k);
    beschermd.add(rij);
    rijen.push(rij);
    lot.push(`${d.id} "${k.object}": toegevoegd, want afbouwen is niet de enige remarketingactie (C3)`);
  }
  // Een verliespost die geen stap noemt (#40), en de bundel van een rode structuurdiagnose (C1: de tweede
  // hoofddiagnose krijgt zijn actie, in de laag structuur, met "na actie N"); daarna aanvullen tot het minimum.
  const onbesproken = new Set((opts.onbesprokenVerliesposten ?? []).map((n) => n.toLowerCase()));
  // Jury maandrun 19 december 2026, verbeterpunt 2: de eerste kandidaat van een HOOFDDIAGNOSE (rood, zie hoofddiagnoses) is
  // verplicht, net als een onbesproken verliespost en de bundel van een rode structuur. Op een van de accounts viel de actie
  // van de rode hoofddiagnose (opschalen onder break-even) stil weg omdat er al drie modelacties waren. Bewust niet elke rode
  // diagnose: op de vorm van het leadaccount (vier rode diagnoses naast de meting) verdrongen hun kandidaten dan elke keuze
  // van de synthese. Een rode diagnose die geen hoofddiagnose is, vult aan en staat anders met haar reden in de bijlage.
  // Eerst de verplichte, dan de aanvulling tot het minimum; elke kandidaat die niet in de tabel komt, krijgt een regel.
  const hoofd = hoofddiagnoses(opts.diagnoses);
  const isVerplicht = (d: Diagnose, k: KandidaatActie) => (d.detector === "verlies" && onbesproken.has(k.object.toLowerCase()))
    || (d.uitkomst === "rood" && k === d.gevolgen.kandidaatActies[0] && (hoofd.includes(d.detector) || d.detector === "structuur"));
  const volgorde = [...kandidaten.filter((x) => isVerplicht(x.d, x.k)), ...kandidaten.filter((x) => !isVerplicht(x.d, x.k))];
  const hoofdRij = new Set<Actierij>();
  for (const { d, k } of volgorde) {
    if (k.laag === "meting" || behandeld.has(k)) continue;
    if (gedekt(k, d)) { lotGedekt(d, k); continue; }
    behandeld.add(k);
    const verliespost = d.detector === "verlies" && onbesproken.has(k.object.toLowerCase());
    const structuur = d.detector === "structuur" && d.uitkomst === "rood" && k === d.gevolgen.kandidaatActies[0];
    const verplicht = isVerplicht(d, k);
    if (!verplicht && rijen.length >= MIN_ACTIES) { lot.push(`${d.id} "${k.object}": niet opgenomen (${d.uitkomst}, ${d.uitkomst === "rood" && hoofd.includes(d.detector) ? "niet de eerste actie van de hoofddiagnose" : "geen hoofddiagnose"}), al ${rijen.length} acties: "${kort(k.ingreep, 100)}"`); continue; }
    // Alleen de structuur en een rode hoofddiagnose dringen voor (een onbesproken verliespost die niet rood is, vult zoals vroeger).
    const dringt = structuur || (verplicht && d.uitkomst === "rood");
    if (dringt && !maakRuimte(`${structuur ? "de structuur" : verliespost ? "een onbesproken verliespost" : "een hoofddiagnose"} (${d.id})`)) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties in de keten of met een diagnose: "${kort(k.ingreep, 100)}"`); continue; }
    if (rijen.length >= MAX_ACTIES) { lot.push(`${d.id} "${k.object}": niet opgenomen, al ${MAX_ACTIES} acties: "${kort(k.ingreep, 100)}"`); continue; }
    const rij = naarRij(d, k);
    if (dringt) beschermd.add(rij);
    // De actie van een hoofddiagnose buiten de keten (bijsturing, hygiëne, evaluatie) staat in de top drie, direct na de meting
    // en een vastgesteld mechanisme: het is de ingreep van de maand. Een structuuractie volgt de lagen (C2) en blijft achteraan.
    if (d.uitkomst === "rood" && hoofd.includes(d.detector) && !inKeten(k.laag)) hoofdRij.add(rij);
    rijen.push(rij);
    lot.push(`${d.id} "${k.object}": toegevoegd${verliespost ? " (verliespost die geen stap noemt)" : structuur ? " (de structuur is een hoofddiagnose)" : verplicht ? " (hoofddiagnose: verplicht)" : " (aanvulling tot het minimum)"}`);
  }
  // Jury maandrun 19 december 2026, verbeterpunt 2: een budget omhoog alleen op een campagne die ZELF in de focusmaand en in
  // de lopende maand boven break-even rendeert (budgetOmhoogBesluit), en elk bedrag van het model door budgetstap(): hooguit
  // 20% per stap (begrensBudgetVerhoging). Op een van de accounts stond een verhoging van 50% in één stap op een campagne die in de
  // lopende maand op de helft van break-even zat. Alleen met opts.rendement en een bruikbare waarde (geen geenRoas); de
  // regeltekst van een detector (in stappen van hooguit 20%) wordt niet herschreven, wel getoetst.
  if (opts.rendement && opts.rendement.breakEven !== null && opts.rendement.breakEven > 0 && !geenRoas) {
    const be = opts.rendement.breakEven;
    for (let i = rijen.length - 1; i >= 0; i--) {
      const r = rijen[i];
      if (r.laag === "meting" || r.laag === "evaluatie" || !verhoogtBudget(zonderNamen(r.ingreep, [r.campagne]))) continue;
      if (OP_ACCOUNTNIVEAU.test(r.campagne)) continue;
      const reden = budgetOmhoogBesluit({ campagne: r.campagne, breakEven: be, rendement: opts.rendement.perCampagne(r.campagne), lopendGeladen: opts.rendement.lopendGeladen, lopendTot: opts.rendement.lopendTot ?? null });
      if (reden) {
        lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): weg, geen budget omhoog: ${reden}`);
        rijen.splice(i, 1);
        continue;
      }
    }
  }
  for (let i = 0; i < rijen.length; i++) {
    const r = rijen[i];
    if (r.bron.startsWith("diagnose") || opts.diagnoses.some((x) => x.label === r.waarom && x.gevolgen.kandidaatActies.some((k) => k.ingreep === r.ingreep))) continue;
    const begrensd = begrensBudgetVerhoging(r.ingreep);
    if (!begrensd) continue;
    lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): budgetstap begrensd tot hooguit ${DREMPELS.budgetWijzigingMin}% (eerste stap ${begrensd.eerste.toLocaleString("nl-NL", { maximumFractionDigits: 2 })} in plaats van ${begrensd.naar.toLocaleString("nl-NL", { maximumFractionDigits: 2 })})`);
    // De leerfasezin bij een grotere stap blijft in het risico (eigenaar, vraag 12: in één keer mag ook, met die melding).
    const nieuw = { ...r, ingreep: begrensd.tekst };
    if (beschermd.has(r)) beschermd.add(nieuw);
    if (voorrang.has(r)) voorrang.add(nieuw);
    if (hoofdRij.has(r)) hoofdRij.add(nieuw);
    rijen[i] = nieuw;
  }
  // De acties langs de eigen regels (actieregels.ts): uitsluiten wordt een eigen groep, een oordeel op conversies wacht op
  // de meetfix en de piek, en wat er al staat wordt "evalueer vanaf <datum>" (jury maandrun 11 december 2026, fout d).
  for (let i = 0; i < rijen.length; i++) {
    const r = legLangsEigenRegels(rijen[i], { verboden, naPiek, diagnoses: opts.diagnoses, campagneType, productBekend: opts.productBekend });
    if (beschermd.has(rijen[i])) beschermd.add(r.rij);
    if (hoofdRij.has(rijen[i])) hoofdRij.add(r.rij);
    if (voorrang.has(rijen[i])) voorrang.add(r.rij);
    rijen[i] = r.rij;
    lot.push(...r.notities);
  }
  // Jury maandrun 18 december 2026, verbeterpunt 2: "wanneer" volgt de piek en de eigen wijzigingen (actieregels.ts).
  for (let i = rijen.length - 1; i >= 0; i--) {
    const w = wanneerVolgtStand(rijen[i], { naPiek, diagnoses: opts.diagnoses, voorrang: voorrang.has(rijen[i]), vanDiagnose: rijen[i].bron.startsWith("diagnose") });
    lot.push(...w.notities);
    if (!w.rij) { rijen.splice(i, 1); continue; }
    if (beschermd.has(rijen[i])) beschermd.add(w.rij);
    if (hoofdRij.has(rijen[i])) hoofdRij.add(w.rij);
    if (voorrang.has(rijen[i])) voorrang.add(w.rij);
    rijen[i] = w.rij;
  }
  // C2: in de volgorde van de lagen; wat na de vijfde valt, is de latere laag.
  const opLaag = sorteerOpLaag(rijen);
  // Voorrang direct na de meting (verbeterpunt 5).
  const gesorteerd = [...opLaag.filter((r) => r.laag === "meting"), ...opLaag.filter((r) => r.laag !== "meting" && voorrang.has(r)),
    ...opLaag.filter((r) => r.laag !== "meting" && !voorrang.has(r) && hoofdRij.has(r)), ...opLaag.filter((r) => r.laag !== "meting" && !voorrang.has(r) && !hoofdRij.has(r))];
  // Jury maandrun 18 december 2026, verbeterpunt 5: een beschermde actie (de meting, Auto-Apply uit, een vastgesteld
  // mechanisme) gaat ook bij het afkappen niet verloren: eerst valt de laatste rij die niet beschermd is.
  const lijst = [...gesorteerd];
  while (lijst.length > MAX_ACTIES) {
    let i = lijst.length - 1;
    while (i >= 0 && (beschermd.has(lijst[i]) || voorrang.has(lijst[i]) || lijst[i].laag === "meting")) i--;
    if (i < 0 || !lijst.slice(MAX_ACTIES).some((r) => beschermd.has(r) || voorrang.has(r))) break;
    const [weg] = lijst.splice(i, 1);
    lot.push(`"${kort(weg.ingreep, 80)}" (${weg.campagne}): niet opgenomen, al ${MAX_ACTIES} acties (laag ${LAAG_NAAM[weg.laag]}; een beschermde actie gaat voor)`);
  }
  for (const r of lijst.slice(MAX_ACTIES)) lot.push(`"${kort(r.ingreep, 80)}" (${r.campagne}): niet opgenomen, al ${MAX_ACTIES} acties (laag ${LAAG_NAAM[r.laag]})`);
  const gekozen = lijst.slice(0, MAX_ACTIES);
  const wijzigingen = opts.diagnoses.filter((d) => d.detector === "wijzigingen" && d.uitkomst === "oranje");
  const metingIndex = gekozen.findIndex((r) => r.laag === "meting");
  const uit = gekozen.map((r, i): Actierij => {
    const na = naActie(gekozen, i);
    const conflicten = [...r.conflicten];
    // C11: wat de code zelf ziet botsen.
    gekozen.forEach((ander, j) => {
      if (j !== i && r.laag !== "meting" && gelijk(ander.campagne, r.campagne)) conflicten.push(`Raakt dezelfde campagne als actie ${j + 1}: niet in dezelfde twee weken, anders is het effect niet te scheiden`);
    });
    for (const d of wijzigingen) {
      if (r.laag !== "evaluatie" && (d.campagnes ?? []).some((c) => gelijk(c, r.campagne))) conflicten.push(`${r.campagne} is recent zelf gewijzigd (${d.id}): eerst die wijziging evalueren`);
    }
    if (metingIndex >= 0 && metingIndex !== i && (r.laag === "bijsturing" || r.laag === "structuur")) {
      conflicten.push(`Stuurt op de kolom Conversies, die actie ${metingIndex + 1} (meting) verandert: lees het effect niet over die overgang heen`);
    }
    // Verbeterpunt 5: samenvoegen van campagnes die de Catch-opzet afknijpt, wacht op die opzet; hun cijfers zijn nu die
    // van een campagne zonder haar verkeer.
    const catchWacht = samenvoegenWachtOpCatch(r, opts.diagnoses);
    if (catchWacht) conflicten.push(catchWacht.conflict);
    const wanneer = na && !/\bna actie\b/i.test(r.wanneer) ? `${na}; ${r.wanneer}` : r.wanneer;
    const vast = beschermd.has(r) || voorrang.has(r) || r.laag === "meting";
    return { ...r, wanneer: catchWacht ? `${catchWacht.wanneer}; ${wanneer}` : wanneer, conflicten: [...new Set(conflicten)], ...(vast ? { beschermd: true } : {}) };
  });
  return { rijen: uit, lot, geweigerd, vragen: [...new Set(biedVragen)], geschrapt };
}

// ── De consistentiepoort van de acties (jury maandrun 17 december 2026, verbeterpunt 10) ─────────────────

/** De soort ingreep, grof: twee acties van dezelfde soort op hetzelfde object zijn één actie. */
const INGREEP_SOORTEN: ReadonlyArray<readonly [string, RegExp]> = [
  ["uitsluiting weghalen", /\b(?:verwijder\w*|schrap\w*|ophef\w*|opheffen|hef\w*\s+op|haal\s+(?:\w+\s+){0,6}weg)\b[^.]*\b(?:negative\w*|negatie\w*|uitsluit\w*)|\b(?:negative\w*|negatie\w*|uitsluit\w*)\b[^.]*\b(?:verwijder\w*|opheffen|weghal\w*)\b/i],
  // Review 17 december 2026, punt 7: niet elke "voeg ... uit"-zin; "sluit ... uit", of toevoegen MET een uitsluiting.
  ["uitsluiting toevoegen", /\bsluit\w*\b[^.]*\buit\b|\bvoeg\w*\b[^.]*\b(?:negative\w*|negatie\w*|uitsluiting\w*)\b/i],
  ["pauzeren", /\bpauzeer\w*|\bpauzeren\b/i],
  ["samenvoegen", /\b(?:samenvoeg\w*|voeg\w*\s+(?:\w+\s+){0,6}samen|bundel\w*|portfoliostrategie)\b/i],
  ["budget", /\bbudget\w*/i],
  ["bod", /\bbod\b|\bbiedingen\b|\bbied\w*|\bCPC\b/i],
  ["advertentie", /\badvertentie\w*|\bRSA\b/i],
];
export function ingreepSoort(t: string): string | null {
  return INGREEP_SOORTEN.find(([, re]) => re.test(t))?.[0] ?? null;
}
/** De genoemde objecten in een ingreep: wat tussen aanhalingstekens staat (zoekwoorden, advertenties, campagnes). */
function genoemdeObjecten(t: string): Set<string> {
  return new Set([...t.matchAll(/['"‘’“”]([^'"‘’“”]{2,80})['"‘’“”]/g)].map((m) => m[1].trim().toLowerCase()));
}

/**
 * Ontdubbelt de acties op campagne + object + ingreep: dezelfde campagne, dezelfde soort ingreep en een overlap in de
 * genoemde objecten (of zonder objecten een gelijke tekst) is één actie. De rij met de meeste objecten blijft, op de plek
 * van de eerste. Zuiver.
 */
export function ontdubbelActies<T extends Pick<Actierij, "campagne" | "ingreep">>(rijen: readonly T[]): { rijen: T[]; lot: string[] } {
  const uit: T[] = [];
  const lot: string[] = [];
  const normaal = (s: string) => s.toLowerCase().replace(/[^a-z0-9à-ÿ ]+/g, " ").replace(/\s+/g, " ").trim();
  // Review 17 december 2026, punt 7: de campagnenaam zelf tussen aanhalingstekens is geen gedeeld object (de campagne is
  // al gelijk); anders werden twee verschillende bodacties die allebei de campagne citeren één actie.
  const objecten = (r: T) => { const o = genoemdeObjecten(r.ingreep); o.delete(String(r.campagne ?? "").trim().toLowerCase()); return o; };
  for (const r of rijen) {
    const soort = ingreepSoort(r.ingreep);
    const obj = objecten(r);
    const i = uit.findIndex((x) => gelijk(x.campagne, r.campagne) && (normaal(x.ingreep) === normaal(r.ingreep)
      || (!!soort && ingreepSoort(x.ingreep) === soort && [...objecten(x)].some((o) => obj.has(o)))));
    if (i < 0) { uit.push(r); continue; }
    const blijft = objecten(uit[i]).size >= obj.size ? uit[i] : r;
    const weg = blijft === r ? uit[i] : r;
    uit[i] = blijft;
    lot.push(`"${kort(weg.ingreep, 80)}" (${weg.campagne}): weg, dezelfde ingreep als "${kort(blijft.ingreep, 80)}"`);
  }
  return { rijen: uit, lot };
}

/** De algemene risico- en terugwegzinnen van maand-aanbevelingen.ts (routeVoor): bij opruimwerk passen ze niet. */
const ALGEMEEN_RISICO = /^(?:Een test kost budget zonder zekerheid dat hij rendeert\.|Te hard ingrijpen kan ook converterend verkeer afsnijden\.|Opschalen op een onbetrouwbare meting vergroot het verkeerde\.)$/;
const ALGEMENE_TERUGWEG = /^(?:Zet de test op|Houd de ingreep op|Schaal .+ pas verder op)/;
export const HYGIENE_RISICO = "Laag: opruimwerk, met één wijziging terug te draaien; het kost geen testbudget.";
export const hygieneTerugweg = (campagne: string): string => `Kijk na een week in de zoektermen van ${campagne} of de bedoelde termen weer vertoond worden en er geen ongewenst verkeer bijkomt; zo niet, zet de wijziging terug.`;

/** Een hygiëne-actie met de algemene test-risicozin of test-terugweg krijgt die van opruimwerk. Zuiver. */
export function metHygieneTeksten<T extends Pick<Actierij, "laag" | "risico" | "bijMislukking" | "campagne">>(r: T): T {
  if (r.laag !== "hygiene") return r;
  return {
    ...r,
    risico: ALGEMEEN_RISICO.test(r.risico.trim()) || !r.risico.trim() ? HYGIENE_RISICO : r.risico,
    bijMislukking: ALGEMENE_TERUGWEG.test(r.bijMislukking.trim()) || !r.bijMislukking.trim() ? hygieneTerugweg(r.campagne) : r.bijMislukking,
  };
}

const SAMENVOEGEN = /\b(?:samenvoeg\w*|voeg\w*\s+(?:\w+\s+){0,6}samen|bundel\w*|portfoliostrategie|consolid\w*)\b/i;

/**
 * Een samenvoeging die een hoofdcampagne van een vastgestelde Catch-opzet raakt (diagnose met catchOpzet): wacht tot die
 * opzet is rechtgezet. Null als de rij geen samenvoeging is of geen van die campagnes raakt. Zuiver.
 */
export function samenvoegenWachtOpCatch(r: Pick<Actierij, "campagne" | "ingreep">, diagnoses: readonly Diagnose[]): { wanneer: string; conflict: string } | null {
  if (!SAMENVOEGEN.test(r.ingreep)) return null;
  const tekst = `${r.campagne} ${r.ingreep}`.toLowerCase();
  const hoofd = diagnoses.flatMap((d) => d.catchOpzet?.hoofd ?? []).filter((h) => tekst.includes(h.toLowerCase()));
  if (hoofd.length === 0) return null;
  return {
    wanneer: "pas nadat de Catch-opzet is rechtgezet of als bewust bevestigd",
    conflict: `Hangt af van de Catch-opzet: ${hoofd.map((h) => `"${h}"`).join(", ")} verliest nu verkeer aan een campagne op een hogere prioriteit; eerst die vraag, dan pas samenvoegen`,
  };
}

/**
 * De meetregel die maand-aanbevelingen.ts aan elke actie hangt ("Wijzig niets anders aan X in dezelfde twee weken, zodat
 * het effect te meten is."). In de tabel stond hij in elke rij van de kolom Wanneer; sinds ronde 3 één keer in de kolomkop.
 */
export const MEETVENSTER_ZIN = /\s*Wijzig niets anders aan .+? in dezelfde twee weken, zodat het effect te meten is\.\s*/g;
export const WANNEER_KOP = "Wanneer";
/** Het merkteken in de kolom Wanneer bij een rij met het meetvenster, en de voetnoot eronder (review ronde 3, klein 5). */
export const MEETVENSTER_MERK = "¹";
export const MEETVENSTER_VOETNOOT = `${MEETVENSTER_MERK} Daarna twee weken niets anders aan die campagne wijzigen, zodat het effect te meten is.`;

/**
 * Een "wanneer" is een moment of een voorwaarde, geen werkwijze (jury maandrun 12 december 2026, punt 10: "Vergelijk de
 * conversieacties in Google Ads met de orders ..." stond als wanneer bij actie 1). Een zin die niet met een moment of een
 * voorwaarde begint, wordt "nu"; de werkwijze staat in de bijlage (de beslisregel en de voorwaarde van de stap).
 */
const MOMENT = /^\s*(?:nu\b|na\b|vanaf\b|zodra\b|pas\b|deze\s+(?:maand|week)\b|binnen\b|over\s+\d|op\s+\d|in\s+(?:de\s+)?(?:week|maand|januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)\b|direct\b|meteen\b|eerst\b|als\b|wanneer\b|nadat\b|niet\s+gepland\b|\d{4}-\d{2}-\d{2})/i;
/**
 * Een toekomstig moment of een deadline ERGENS in de zin (review ronde 2: "Over twee weken, na de evaluatie", "Uiterlijk 17
 * januari 2027", "Volgende maand", "Medio januari" werden "nu", het tegendeel van een actie die bewust later moet). Zo'n
 * zin blijft staan zoals hij is; alleen een zin zonder enig moment is een werkwijze en wordt "nu".
 */
const MAANDNAAM = "(?:januari|februari|maart|april|mei|juni|juli|augustus|september|oktober|november|december)";
const MOMENT_ERGENS = new RegExp(String.raw`\b(?:over\s+(?:een|één|twee|drie|vier|vijf|zes|\d+|enkele|een\s+paar)\s+(?:dag|dagen|week|weken|maand|maanden)|uiterlijk|(?:volgende|komende)\s+(?:dag|week|weken|maand|maanden|kwartaal|jaar|ronde|run|analyse|maandanalyse|maandag|dinsdag|woensdag|donderdag|vrijdag)|(?:medio|begin|eind|einde)\s+(?:${MAANDNAAM}|\d|van\s+de|de\s+(?:week|maand)|volgende|komende|het\s+kwartaal)|vóór|voor\s+(?:\d|${MAANDNAAM}|de\s+(?:volgende|komende))|tot\s+(?:en\s+met\s+)?\d|na\s+(?:afloop|de\s+evaluatie|evaluatie)|morgen|later|kwartaal|maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|week\s+\d|\d{1,2}\s+${MAANDNAAM}|${MAANDNAAM}\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}-\d{1,2}(?:-\d{2,4})?)`, "i");
export function alsMoment(t: string): string {
  const z = (t ?? "").trim();
  if (!z) return z;
  return MOMENT.test(z) || MOMENT_ERGENS.test(z) || new RegExp(MEETVENSTER_ZIN.source).test(z) ? z : "nu";
}

/**
 * De kolom Wanneer: zonder het meetvenster. Een rij die alleen het meetvenster had, is "Nu" (de regel hoort bij een
 * ingreep die nu kan); een rij zonder enig moment is "Niet gepland", geen "Nu" (review ronde 3, klein 5). Alleen een rij
 * met het meetvenster krijgt het merkteken: de voetnoot geldt niet voor een meetactie zonder die regel.
 */
const MAANDNUMMER: Record<string, number> = { januari: 1, februari: 2, maart: 3, april: 4, mei: 5, juni: 6, juli: 7, augustus: 8, september: 9, oktober: 10, november: 11, december: 12 };
const DATUM_IN_TEKST = new RegExp(String.raw`\b(\d{1,2})\s+(${MAANDNAAM})\s+(\d{4})\b`, "gi");

/**
 * Eén datum per actie (jury maandrun 17 december 2026, verbeterpunt 10): "pas na de meetfix en niet vóór 30 december
 * 2026, en na 14 dagen naast de oude actie" in één cel wordt "vanaf <de laatste datum>" (met "na de meetfix" als die
 * voorwaarde erin staat). De volledige zin staat in de bijlage. Met hoogstens één datum: ongewijzigd. Zuiver.
 */
export function eenDatum(t: string): string {
  const data = [...t.matchAll(DATUM_IN_TEKST)].map((m) => ({
    tekst: m[0], sleutel: Number(m[3]) * 10_000 + MAANDNUMMER[m[2].toLowerCase()] * 100 + Number(m[1]),
    // Review 17 december 2026, punt 5: "uiterlijk X" is een deadline, geen startdatum.
    deadline: /\b(?:uiterlijk|vóór|voor|tot|op\s+zijn\s+laatst)\s*$/i.test(t.slice(0, m.index)) && !/\bniet\s+(?:vóór|voor)\s*$/i.test(t.slice(0, m.index)),
  }));
  if (new Set(data.map((d) => d.sleutel)).size < 2) return t;
  // Benoemde controlemomenten ("verkeer vanaf A, conversies vanaf B"): elk moment is een eigen controle, laten staan.
  if (new RegExp(String.raw`^\s*\w+\s+vanaf\s+${DATUM_IN_TEKST.source}(?:\s*[,;]\s*(?:en\s+)?\w+\s+vanaf\s+${DATUM_IN_TEKST.source})+\s*$`, "i").test(t)) return t;
  const start = data.filter((d) => !d.deadline).sort((a, b) => b.sleutel - a.sleutel)[0];
  const eind = data.filter((d) => d.deadline).sort((a, b) => a.sleutel - b.sleutel)[0];
  const na = /meetfix/i.test(t) ? " (na de meetfix)" : "";
  if (!start) return `uiterlijk ${eind.tekst}${na}`;
  return `vanaf ${start.tekst}${na}${eind && eind.sleutel > start.sleutel ? `, uiterlijk ${eind.tekst}` : ""}`;
}

function wanneerCel(t: string): string {
  const metVenster = new RegExp(MEETVENSTER_ZIN.source).test(t);
  const rest = eenDatum(t.replace(MEETVENSTER_ZIN, " ").trim().replace(/[;,]\s*$/, "").trim());
  if (!metVenster) return rest || "Niet gepland";
  return `${rest || "Nu"} ${MEETVENSTER_MERK}`;
}

export function actieTabel(rijen: readonly Actierij[]): string {
  if (rijen.length === 0) return `${ACTIES_KOP}\n\nGeen actie die de data draagt.`;
  const cellen = rijen.map((r) => wanneerCel(r.wanneer));
  return [
    ACTIES_KOP, "",
    `| # | Laag | Campagne | Ingreep | Waarom | Verwacht effect | Risico | ${WANNEER_KOP} | Wie |`,
    "|---|---|---|---|---|---|---|---|---|",
    ...rijen.map((r, i) => `| ${i + 1} | ${cel(LAAG_NAAM[r.laag])} | ${cel(r.campagne)} | ${celHeel(r.ingreep)} | ${cel(r.waarom)} | ${cel(r.verwachtEffect)} | ${cel(r.risico)} | ${celHeel(cellen[i])} | ${cel(r.wie)} |`),
    ...(cellen.some((c) => c.endsWith(MEETVENSTER_MERK)) ? ["", MEETVENSTER_VOETNOOT] : []),
  ].join("\n");
}

/**
 * Het blok "[Databasis: ...]" dat de prompt van een stap meekreeg, hoort niet in de klantlaag (jury maandrun 18 december
 * 2026, verbeterpunt 3: het stond in de stapalinea's en in de dekking). Zuiver.
 */
export function zonderDatabasis(t: string): string {
  return t.replace(/\s*\[Databasis:[^\]]*\]\s*/g, " ").replace(/[ \t]{2,}/g, " ").replace(/ +([.,;:])/g, "$1").trim();
}

/** "93.0%" is in het Nederlands "93,0%" (jury maandrun 18 december 2026, verbeterpunt 3). Alleen met één of twee decimalen. */
export const nlProcent = (t: string): string => t.replace(/(\d)\.(\d{1,2})\s?%/g, "$1,$2%");

/**
 * Tekst voor de klant: geen regelcodes (zonderRegelcodes), geen interne sleutels (de klant-id "gads-123", namen als
 * geen_roas_advies), geen "Thread:" en geen losse "null" ("Search IS - null"). De jury van 11 december las ze allemaal
 * in het document dat naar de klant zou gaan.
 */
export function klantTekst(t: string): string {
  return nlProcent(zonderDatabasis(zonderRegelcodes(t)))
    // "account gads-123: x" is "het account: x", niet "account Account: x" (review ronde 3, klein 4).
    // Ook het formaat van een nieuwe klant, gads-<nummer>-<sleutel> (lib/tenancy/google-klant-id.ts).
    .replace(new RegExp(`\\baccount\\s+${GOOGLE_KLANT_ID_BRON}\\b`, "gi"), "het account")
    .replace(new RegExp(`\\b${GOOGLE_KLANT_ID_BRON}\\s*:\\s*`, "g"), "Account: ")
    .replace(new RegExp(`\\b${GOOGLE_KLANT_ID_BRON}\\b`, "g"), "het account")
    .replace(/^\s*(?:primary\s+)?thread\s*:.*$/gim, "")
    // Interne voorvoegsels van de stappen (review ronde 3, K4).
    .replace(/\b(?:primaire\s+thread|werkwijze\s+[A-Z])\s*:\s*/gi, "")
    // "Waarde: null" wordt "Waarde: onbekend"; een losse " - null" achter een kolomnaam valt weg (klein 4).
    // Jury 12 december, punt 10: interne woorden in gewone taal.
    .replace(/\bhet structuurvenster\b/gi, "het venster")
    .replace(/\bstructuurvenster\b/gi, "venster")
    .replace(/\(klantfeit:\s*/gi, "(opgave van de klant: ")
    .replace(/:\s*null\b\.?/gi, ": onbekend")
    .replace(/\s*-\s*null\b\.?/gi, "")
    .replace(/\(\s*null\s*\)/gi, "")
    // Alleen een bekende interne sleutel wordt gewone taal; een naam van de klant met underscores (een conversieactie
    // "chat_widget_click GTM", een product-id) blijft zoals hij in Google Ads staat (klein 4).
    .replace(/(?<![\w-])[a-z]+(?:_[a-z]+)+(?![\w-])/g, (m) => (isInterneSleutel(m) ? m.replace(/_/g, " ") : m))
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * Een interne sleutel van de poorten en detectoren ("geen_roas_advies", "budget_weg_op_lage_roas"): de voorvoegsels van de
 * regels in diagnose-types.ts en actiepoort.ts. Tot ronde 3 werd elke snake_case gewone taal, ook de namen van
 * conversieacties van zes klanten.
 */
const INTERNE_SLEUTEL = /^(?:geen|niet|verboden|rsa|verwijderen|producten|samenvoegen|budget|afspraak|merk|labelstrategie|rendement|search|opschalen|kern|meting|telling|waarde|doel)_[a-z_]+$/;
const isInterneSleutel = (m: string): boolean => INTERNE_SLEUTEL.test(m);

/** Engelse en interne woorden uit de stappen, met het Nederlandse woord dat de klant kent (review ronde 3, K4). */
const KLANTWOORDEN: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bad[- ]copy\b/gi, "advertentietekst"],
  [/\bad schedule\b/gi, "advertentieplanning"],
  [/\bcheckout funnel\b/gi, "afrekenstappen"],
  [/\bfunnel\b/gi, "trechter"],
  [/\bbleeders?\b/gi, "verliesposten"],
  [/\bspend\b/gi, "kosten"],
  [/\b(?:ad|advertentie)\s+\d{6,}\b/gi, "een advertentie"],
  [/\bDESKTOP\b/g, "desktop"], [/\bMOBILE\b/g, "mobiel"], [/\bTABLET\b/g, "tablet"],
  // Jury maandrun 12 december 2026, punten 8 en 10: Engels jargon en een label dat iets anders zegt dan het getal. "De
  // veilingvraag is gezond (+68,8%)" ging over de groei van de vertoningen, niet over de vraag.
  [/\bcontainment\b/gi, "inperken"],
  [/\bCVR-lekkage\b/gi, "een lagere conversieratio"],
  [/\bcreative fatigue\b/gi, "slijtage van de advertenties"],
  [/\bveilingvraag\b/gi, "het aantal vertoningen"],
];

/** Een zin die een ingreep voorschrijft: die hoort in de actietabel (door de actiepoort), niet in een stapalinea. */
const ADVIESZIN = /\b(?:vereist|vereisen|moet(?:en)?\s+(?:\w+\s+){0,3}(?:worden|verhoogd|verlaagd|gepauzeerd|uitgesloten|aangepast)|stop(?=\s|$)|stoppen\b|stopzet\w*|sluit\s+(?:\w+\s+){0,6}uit\b|uitsluiten\b|uitsluiting\s+van|verhoog\b|verhogen\b|verlaag\b|verlagen\b|pauzeer\b|pauzeren\b|schaal\s+(?:\w+\s+){0,3}op\b|opschalen\b|bodcorrectie\w*|biedaanpassing\w*|aanbevolen|raden?\s+(?:\w+\s+){0,3}aan\b|advies\s*:|noodzakelijk\b|is\s+nodig\b|dient\s+(?:\w+\s+){0,3}te\b|\w*uitsluiting(?:en)?\s+(?:\w+\s+){0,4}(?:is|zijn)\s+(?:\w+\s+){0,2}(?:nodig|noodzakelijk|gewenst))/i;
/** Een oordeel over apparaten of ROAS: bij een rode meting niet in het klantdocument (jury punt 168). */
const APPARAAT_OF_ROAS = /\b(?:desktop|mobiel\w*|mobile|tablet\w*|apparaat\w*|apparaten|device\w*|roas)\b/i;

/**
 * Een stapalinea voor de klant: de klanttekst, de Engelse en interne woorden vervangen, zonder advieszinnen (die staan
 * in de actietabel, langs de actiepoort), en bij een rode meting zonder apparaat- of ROAS-oordeel. Leeg als er niets
 * overblijft.
 */
export function stapAlineaTekst(t: string, opties: { metingRood?: boolean; verboden?: ReadonlySet<string>; codecijfers?: Codecijfers } = {}): string {
  let tekst = klantTekst(t);
  for (const [patroon, woord] of KLANTWOORDEN) tekst = tekst.replace(patroon, woord);
  const geenRoas = [...(opties.verboden ?? [])].some((v) => v.startsWith("geen_roas"));
  const zinnen = tekst.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).filter((z) => z.trim() !== "");
  return zinnen
    .filter((z) => !ADVIESZIN.test(z))
    .filter((z) => !(opties.metingRood && APPARAAT_OF_ROAS.test(z)))
    // Jury maandrun 19 december 2026, verbeterpunt 7: een zin die de eigen cijfers tegenspreekt (stapzinnen.ts).
    // Review ronde 12: de vervangzin van de code noemt ROAS als rendement; waar dat verboden is (L-01, A-01), valt hij weg.
    .map((z) => {
      const nieuw = opties.codecijfers ? zinTegenCode(z, opties.codecijfers).zin : z;
      return nieuw !== null && nieuw !== z && geenRoas && ROASMAAT.test(nieuw) ? null : nieuw;
    })
    .filter((z): z is string => z !== null)
    .map((z) => zinZonderBewustNiet(z, opties.verboden))
    .filter((z): z is string => z !== null)
    .join(" ")
    .trim();
}

/**
 * De consistentiepoort van de stapteksten en kansen (jury maandrun 17 december 2026, verbeterpunt 10): een zin die een
 * OORDEEL geeft op wat "Wat we nu bewust niet doen" uitsluit. Stap 1 schreef "converteerde zeer efficiënt op een CPA
 * van ..." terwijl de lijst zei "Geen oordeel op conversies, kosten per conversie of ROAS" (de CPA was vooral leads).
 * Een beschrijving zonder oordeel ("de CPA was X") blijft; een oordeel op gemeten VERKOPEN ook (een andere kolom).
 */
const CONVERSIEMAAT = /\bCPA\b|\bCPL\b|kosten per conversie|\bconversieratio\b|\bconverteerde\b|\bconverteert\b/i;
const ROASMAAT = /\bROAS\b/i;
// Review 17 december 2026, punt 3: smaller dan eerst. "best\w*" ving "bestedingen", "goed\w*" ook "goedkoper" en "goed
// meetbaar", en "sterk" ook een beweging ("steeg sterk van X naar Y"): dat zijn beschrijvingen, geen oordeel.
const BEWEGING = String.raw`(?:steeg|stegen|stijgt|stijgen|gestegen|daalde|daalden|daalt|dalen|gedaald|groeide|groeiden|groeit|gegroeid|nam|namen|neemt|toegenomen|afgenomen|liep|liepen|loopt|veranderde|wisselde|schommelde)`;
const OORDEEL = new RegExp(String.raw`\b(?:effici[eë]nt\w*|(?<!\b${BEWEGING}\s+(?:\w+\s+)?)(?:sterk|sterke|sterker|sterkst\w*|zwak|zwakke|zwakker|zwakst\w*)|goed(?:e|er|ere|ste)?(?!\s+(?:meetbaar|te\s+(?:meten|zien|volgen)|zichtbaar|gemeten|bijgehouden))|beste|best\s+(?:presterend|converterend)\w*|slecht\w*|uitstekend\w*|rendabel\w*|winstgevend\w*|verlieslatend\w*|te\s+hoog|te\s+laag|presteer\w*|presteert|onder(?:presteer\w*|maats\w*)|bovengemiddeld\w*|ondergemiddeld\w*|gezond\w*|ongezond\w*)\b`, "i");
const OP_VERKOPEN = /\bop\s+(?:gemeten\s+)?verkopen\b|\bper\s+verkoop\b/i;
export function tegenBewustNiet(zin: string, verboden: ReadonlySet<string> | undefined): boolean {
  if (!verboden || verboden.size === 0 || !OORDEEL.test(zin) || OP_VERKOPEN.test(zin)) return false;
  if (verboden.has("geen_conversieoordeel") && (CONVERSIEMAAT.test(zin) || ROASMAAT.test(zin))) return true;
  if ((verboden.has("geen_roas_advies") || verboden.has("geen_roas_als_rendement") || verboden.has("geen_roas_per_maand")) && ROASMAAT.test(zin)) return true;
  if (verboden.has("geen_account_cpa_als_kostprijs") && CONVERSIEMAAT.test(zin) && /\bverkoop\b|\border\b|\bkostprijs\b/i.test(zin)) return true;
  return false;
}

/**
 * Een oordeelsbijwoord achter een conversiewerkwoord ("converteerde [campagne] zeer efficiënt op een CPA van X") valt weg; de
 * beschrijving ("converteerde op een CPA van X") blijft. Review 17 december 2026, punt 3: anders ging met de lof ook een
 * feit uit dezelfde zin weg ("verloor 70,8% vertoningsaandeel door zijn budgetbeperking").
 */
const LOF_NA_CONVERTEREN = /\b(convert\w+(?:\s+[^.;,()]{1,80}?)??)\s+(?:(?:zeer|erg|heel|bijzonder|uiterst|relatief|opvallend|bovengemiddeld)\s+)?(?:effici[eë]nt|sterk|goed|uitstekend|slecht|zwak)(?=\s+(?:op|met|tegen|bij)\b)/gi;

/**
 * Een zin tegen "bewust niet", zo klein mogelijk ingegrepen (review 17 december 2026, punt 3): eerst het oordeelsbijwoord
 * weg (LOF_NA_CONVERTEREN); dan per deel tussen puntkomma's; een bijzin met "terwijl" die zelf geen oordeel geeft, blijft
 * als "Verder geldt dat ...". Null als er niets overblijft. Zuiver.
 */
export function zinZonderBewustNiet(zin: string, verboden: ReadonlySet<string> | undefined): string | null {
  if (!tegenBewustNiet(zin, verboden)) return zin;
  const zacht = zin.replace(LOF_NA_CONVERTEREN, "$1");
  if (!tegenBewustNiet(zacht, verboden)) return zacht;
  const delen = zacht.split(/;\s+/);
  const houd: string[] = [];
  for (const deel of delen) {
    if (!tegenBewustNiet(deel, verboden)) { houd.push(deel); continue; }
    const m = /^(.*?),\s+terwijl\s+(.+)$/.exec(deel);
    if (m && !tegenBewustNiet(m[2], verboden)) houd.push(`Verder geldt dat ${m[2]}`);
  }
  if (houd.length === 0) return null;
  const tekst = houd.join("; ").trim();
  const metHoofdletter = tekst.charAt(0).toUpperCase() + tekst.slice(1);
  return /[.!?]$/.test(metHoofdletter) ? metHoofdletter : `${metHoofdletter}.`;
}

/**
 * De kansen tegen "bewust niet": een kansregel (een genummerd punt) met een oordeel dat de lijst uitsluit, valt weg. Een
 * kans op gemeten verkopen ("ROAS op verkopen") blijft: die leest een andere kolom dan de kolom Conversies. Zuiver.
 */
export function kansenTegenBewustNiet(kansen: string, verboden: ReadonlySet<string>): { tekst: string; weg: string[] } {
  const weg: string[] = [];
  const regels = kansen.split("\n").filter((r) => {
    if (!/^\s*\d+\.\s/.test(r) || !tegenBewustNiet(r, verboden)) return true;
    weg.push(r.trim());
    return false;
  });
  return { tekst: regels.join("\n"), weg };
}

export const STAP_NAAM_NL: Record<number, string> = {
  1: "Account en campagnes", 6: "Producten", 7: "Vraag en zoektermen", 8: "Advertenties", 9: "Doelgroepen en regio's",
  10: "Apparaten", 12: "Checkout, uurschema en netwerken", 13: "Hypotheses en planning",
};

/**
 * Per stap één Nederlandse alinea voor het klantdocument: de conclusie van de stap (al door de cijferpoort), of bij een
 * stap zonder data dat er geen data was. Geen Engelse sjabloonkoppen, geen "null", geen sleutels (klantTekst).
 */
export function stapAlineas(stappen: ReadonlyArray<{ stepNumber: number; stepName: string; step_conclusion?: string | null; narrative?: string | null; zonderData?: boolean }>, opties: { metingRood?: boolean; verboden?: ReadonlySet<string>; codecijfers?: Codecijfers } = {}): string {
  const regels = stappen.filter((s) => s.stepNumber !== 13).map((s) => {
    const naam = STAP_NAAM_NL[s.stepNumber] ?? s.stepName;
    // Zonder conclusie de eerste twee zinnen van het verhaal van de stap (ook al door de cijferpoort). Advies en, bij een
    // rode meting, apparaat- en ROAS-oordelen gaan eruit (stapAlineaTekst, review ronde 3, K4).
    // Jury maandrun 19 december 2026, punt 3: een zin die alleen zegt dat data niet beschikbaar is ("Werkwijze A: data niet
    // beschikbaar.") is geen vaststelling; wat de analyse niet zag, staat onder "Wat we niet konden zien".
    const zonderGeenData = (t: string) => t.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/).filter((z) => z.trim() && !alleenGeenData(z)).join(" ").trim();
    const conclusie = zonderGeenData(stapAlineaTekst(String(s.step_conclusion ?? "").replace(/^\s*conclusie\s*:\s*/i, ""), opties));
    const verhaalZinnen = zonderGeenData(stapAlineaTekst(String(s.narrative ?? "").split("\n").filter((r) => r.trim() && !/^\s*[-*#]/.test(r)).join(" "), opties)).split(/(?<=[.!?])\s+(?=[A-Z])/).filter((z) => z.trim());
    const verhaal = verhaalZinnen.slice(0, 2).join(" ");
    // Jury maandrun 12 december 2026, punt 10: een stapsamenvatting zonder enig getal is een indruk zonder bron ("kampt met
    // slijtage", "lekt door"): die komt er niet in. Jury 19 december 2026, punt 3: daarmee verdween de hele stap (stap 7 en 8
    // bij één account, stap 1 en 8 bij een ander), terwijl het verhaal wel cijfers had. Nu: de conclusie met een getal, anders
    // de eerste twee zinnen van het verhaal als daar een getal in staat, anders de eerste twee verhaalzinnen MET een getal,
    // anders de vaste zin. Elke stap met data staat erin.
    const metCijfer = verhaalZinnen.filter((z) => /\d/.test(z)).slice(0, 2).join(" ");
    const tekst = s.zonderData ? "Niet bekeken: geen data voor deze stap."
      : /\d/.test(conclusie) ? conclusie
      : /\d/.test(verhaal) ? verhaal
      : metCijfer || STAP_ZONDER_VASTSTELLING;
    return `**Stap ${s.stepNumber}, ${naam}.** ${tekst}`;
  });
  return regels.length > 0 ? [STAPPEN_KORT_KOP, "", ...regels.flatMap((r) => [r, ""])].join("\n").trim() : "";
}

/**
 * Een zin die alleen zegt dat data er niet is, zonder getal ("Werkwijze A: data niet beschikbaar.", "Niveau 1 (Audience):
 * data niet beschikbaar."): het label ervoor telt niet mee voor het getal. Zuiver.
 */
export function alleenGeenData(zin: string): boolean {
  const kern = zin.replace(/^\s*(?:werkwijze|niveau)\s+[\w-]+(?:\s*\([^)]*\))?\s*:\s*/i, "");
  return ONTBREEKT_PATROON.test(kern) && !/\d/.test(kern);
}

/** C11: per actie de vier velden van de specialist, in de bijlage (niet op pagina 1). */
export function actiesUitgewerkt(rijen: readonly Actierij[], vragen: readonly string[] = []): string {
  if (rijen.length === 0) return "";
  return [
    UITGEWERKT_KOP, "",
    ...rijen.flatMap((r, i) => [
      `**${i + 1}. ${kort(r.campagne, 120)}**: ${r.ingreep.replace(/\s+/g, " ").trim()}`,
      `- Laag: ${LAAG_NAAM[r.laag]}.`,
      // Verbeterpunt 10: de tabel toont één datum; de volledige voorwaarde staat hier.
      ...(eenDatum(r.wanneer.replace(MEETVENSTER_ZIN, " ").trim()) !== r.wanneer.replace(MEETVENSTER_ZIN, " ").trim() ? [`- Wanneer precies: ${zonderRegelcodes(r.wanneer.replace(MEETVENSTER_ZIN, " ").replace(/\s+/g, " ").trim())}.`.replace(/\.\.$/, ".")] : []),
      `- Waarom het nu zo is: ${kort(waaromNuTekst(r, vragen), 260)}.`.replace(/\.\.$/, "."),
      `- Conflicten: ${r.conflicten.length > 0 ? r.conflicten.map((c) => kort(zonderRegelcodes(c), 220)).join("; ") : "geen bekend conflict"}.`.replace(/\.\.$/, "."),
      `- Bij succes: ${r.bijSucces && gelijk(r.bijSucces, r.verwachtEffect) ? "het verwachte effect uit de tabel" : kort(r.bijSucces || "niet genoemd", 260)}.`.replace(/\.\.$/, "."),
      `- Bij mislukking: ${kort(r.bijMislukking || "niet genoemd", 260)}.`.replace(/\.\.$/, "."),
      "",
    ]),
  ].join("\n").trim();
}

/**
 * De volgorde van "wat speelt" (expertregels G-05): eerst de meting, dan de structuur (C14), dan de
 * verliesposten, dan wat de beweging verklaart (mix, breuk of schommeling, aanbod, seizoen), dan
 * budget, wijzigingen, de orderwaarde naast de CPA (C7), de opbouw van remarketing (C3), naam tegen
 * inhoud (C13), wat ontbreekt (PMax) en als laatste de uitsluitingen (C4: opruimwerk, een bijzaak).
 */
const VOLGORDE: Diagnose["detector"][] = ["meting", "rendement", "structuur", "bieden", "verlies", "mix", "breuk", "aanbod", "seizoen", "budget", "wijzigingen", "afspraken", "orderwaarde", "productdata", "remarketing", "doelgroepen", "overlap", "pmax", "uitsluitingen"];

/**
 * C14: welke detectoren een hoofddiagnose mogen geven, in volgorde (de meting eerst, dan de
 * structuur). Een bijzaak (optimalisatiescore, kwaliteitsscore, custom labels, ongebruikte producten,
 * de uitsluitingen; R20) staat hier niet, en wordt dus nooit hoofddiagnose, ook niet als een latere
 * detector hem rood maakt. Het accounttype, het seizoen, de mix, budget en wijzigingen ook niet: die
 * beschrijven of verklaren, ze zijn geen probleem op zich.
 */
// Jury maandrun 18 december 2026, punt 4: het rendement van een opschaling onder break-even (MR-01, detector "rendement") is
// een hoofdzaak: de grootste geldstroom van de maand, direct na de meting.
export const HOOFD_DETECTOREN: readonly Diagnose["detector"][] = ["meting", "rendement", "structuur", "verlies", "breuk", "aanbod"];

/**
 * Bij een rode meting is alleen de structuur een tweede hoofddiagnose (lessen C14: "bij meting rood en
 * structuur rood komen beide"; de specialist, Q12: tracking en fragmentatie). De verliesposten zijn een
 * oordeel per campagne op de kosten per conversie, en dat is bij een rode meting geen hoofdzaak (T01);
 * een breuk of het aanbod staan dan in "wat speelt", niet bovenaan (review C-a, punt 5).
 * Open: de specialist sprak zich niet uit over een ingestort aanbod naast een kapotte meting; dat
 * staat nu als gewone regel, niet als tweede hoofddiagnose.
 */
const NAAST_RODE_METING: readonly Diagnose["detector"][] = ["structuur", "rendement"];

/**
 * De hoofddiagnoses: de rode detectoren uit HOOFD_DETECTOREN, in die volgorde, hooguit twee. Bij een
 * rode meting komt alleen de structuur erbij (NAAST_RODE_METING).
 */
export function hoofddiagnoses(diagnoses: readonly Diagnose[]): Diagnose["detector"][] {
  const rood = (det: Diagnose["detector"]) => diagnoses.some((d) => d.detector === det && d.uitkomst === "rood");
  const metingRood = rood("meting");
  return HOOFD_DETECTOREN.filter((det) => rood(det) && (!metingRood || det === "meting" || NAAST_RODE_METING.includes(det))).slice(0, MAX_HOOFDDIAGNOSES);
}

/** De regels "wat speelt" voor de samenvatting: de hoofddiagnoses eerst, dan wat rood of oranje is, plus de schommeling en de mix. */
export function speeltRegels(diagnoses: readonly Diagnose[], onbesproken: readonly string[], max: number, render: (t: string) => string = (t) => t): string[] {
  // Een groene "schommeling binnen de spreiding" naast een rode meting of een ingestort aanbod leest als "niets aan de
  // hand" (jury maandrun 11 december 2026, verbeterpunt 6): dan staat hij alleen in de bijlage.
  const roodElders = diagnoses.some((d) => (d.detector === "meting" || d.detector === "aanbod") && d.uitkomst === "rood");
  const telt = (d: Diagnose) => d.uitkomst === "rood" || d.uitkomst === "oranje" || ((d.detector === "breuk" || d.detector === "mix") && d.uitkomst === "groen" && !(d.detector === "breuk" && roodElders));
  const metingRood = diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood");
  const hoofd = hoofddiagnoses(diagnoses);
  const voorvoegsel = (det: Diagnose["detector"]) => (hoofd[0] === det ? "Hoofddiagnose: " : hoofd[1] === det ? "Tweede hoofddiagnose: " : "");
  const regel = (det: Diagnose["detector"], tekst: string) => {
    const v = voorvoegsel(det);
    return `- ${v}${v ? tekst : `${tekst.charAt(0).toUpperCase()}${tekst.slice(1)}`}`;
  };
  // Review van 19 december 2026, punt 2: na de hoofddiagnoses op ernst over ALLE detectoren (rood, dan oranje, dan groen), en
  // binnen dezelfde ernst in de vaste volgorde. Eerst stond een groene mix of schommeling vóór een rood budgetplafond, en met
  // vijf regels in de samenvatting viel het plafond eruit.
  const items: Array<{ tekst: string; ernst: number; hoofd: number }> = [];
  for (const detector of [...hoofd, ...VOLGORDE.filter((d) => !hoofd.includes(d))]) {
    const lijst = diagnoses.filter((d) => d.detector === detector && telt(d));
    if (lijst.length === 0) continue;
    const hoofdRang = hoofd.indexOf(detector);
    if (detector === "verlies") {
      // Eén regel voor alle verliesposten, met de posten die geen stap bespreekt erbij (#40).
      const namen = lijst.flatMap((d) => d.campagnes ?? []);
      const stil = namen.filter((n) => onbesproken.some((o) => o.toLowerCase() === n.toLowerCase()));
      // Bij een rode meting zijn het kandidaten, geen feit: de kosten per conversie rusten op een telling die niet klopt.
      items.push({ tekst: regel(detector, `verliesposten (${metingRood ? "kandidaten, nog geen bewijs zolang de meting rood is: " : ""}een groot deel van de kosten tegen veel hogere kosten per conversie): ${namen.join(", ")}${stil.length > 0 ? `; geen stap bespreekt ${stil.join(", ")}` : ""}.`), ernst: Math.min(...lijst.map((d) => ERNST[d.uitkomst])), hoofd: hoofdRang });
      continue;
    }
    for (const d of [...lijst].sort((a, b) => ERNST[a.uitkomst] - ERNST[b.uitkomst])) {
      // Alleen de rode diagnose van een hoofddetector krijgt het voorvoegsel.
      // De kern (jury 18 december 2026, punt 4): de getallen achter het label, ingevuld (render), zodat "marginale ROAS ... tegen
      // break-even ..." in de samenvatting staat terwijl het label zonder getallen blijft.
      const tekst = `${d.label}${d.kern ? `: ${render(d.kern)}` : ""}${d.campagnes && d.campagnes.length > 0 ? ` (${d.campagnes.slice(0, 3).join(", ")})` : ""}.`;
      items.push({ tekst: d.uitkomst === "rood" ? regel(detector, tekst) : `- ${tekst.charAt(0).toUpperCase()}${tekst.slice(1)}`, ernst: ERNST[d.uitkomst], hoofd: d.uitkomst === "rood" ? hoofdRang : -1 });
    }
  }
  const regels = items.map((x, i) => ({ ...x, i }))
    .sort((a, b) => (a.hoofd >= 0 ? a.hoofd : 99) - (b.hoofd >= 0 ? b.hoofd : 99) || a.ernst - b.ernst || a.i - b.i)
    .map((x) => x.tekst);
  // Vraag 19 (B): onder de aanbeveling van Google is een bijzaak, achteraan, nooit een fout of een hoofddiagnose.
  const bijzaken = diagnoses.filter((d) => d.detector === "bieden").flatMap((d) => d.bijzaken ?? []);
  if (bijzaken.length > 0) {
    // Vóór de uitsluitingen, die de allerlaatste bijzaak blijven (C14).
    const i = regels.findIndex((r) => /uitsluitingen/i.test(r));
    regels.splice(i < 0 ? regels.length : i, 0, `- Onder de aanbeveling van Google (een bijzaak, geen fout): ${bijzaken.slice(0, 3).join("; ")}.`);
  }
  return regels.slice(0, Math.max(0, max));
}

export const NIET_DOEN_KOP = "## Wat we nu bewust niet doen";

/** De verboden die een handeling uitsluiten, in klanttaal; woordregels (breuk, leerfase) staan er niet in. */
const NIET_DOEN: Partial<Record<PoortRegelId, string>> = {
  // Eigenaar, vraag 1 (10 dec 2026): de telling kapot is iets anders dan de waarde kapot.
  // Verbeterpunt 10: de grens precies, zodat een rangorde op GEMETEN VERKOPEN (de kansen) er niet tegenin gaat.
  geen_conversieoordeel: "Geen oordeel op de kolom Conversies (conversies, kosten per conversie of ROAS daaruit): die telling is nu niet betrouwbaar; eerst de meetfix (A-01). Een rangorde op gemeten verkopen is iets anders.",
  geen_roas_advies: "Geen ROAS-doel en geen advies op ROAS: de conversiewaarde is nu geen bruikbare stuurmaat (A-01).",
  geen_roas_per_maand: "De ROAS niet per maand beoordelen: de waardemeting is niet betrouwbaar genoeg; alleen als richting over minstens drie maanden. Kosten per conversie en aantallen mogen wel (A-01).",
  geen_waardebieden_advies: "Niet overstappen op waardebieden (Doel-ROAS, maximale conversiewaarde) zolang de meting niet klopt (A-01, A-06).",
  geen_roas_als_rendement: "De ROAS uit de kolom Conversies niet als rendement lezen: die kolom telt leads, geen verkopen (L-01).",
  geen_opschalen_op_leadkolom: "Niet opschalen op het aantal conversies zolang leads en verkopen niet gescheiden zijn (A-13).",
  geen_account_cpa_als_kostprijs: "De kosten per conversie van het account niet als kostprijs per verkoop gebruiken: het account is gemengd (G-01).",
  geen_strategiewissel_in_piek: "Geen biedstrategie of primaire conversieactie wijzigen in de piek (A-11).",
  // Review correctheid, punt 4: een volgende budget- of doelstap van hooguit 20% na 1,5 tot 2 weken is de volgende stap
  // van hetzelfde advies (vraag 12, 8d), geen nieuw advies; dit verbod mag hem niet blokkeren.
  evalueer_niet_opnieuw_adviseren: "Recente eigen wijzigingen niet opnieuw adviseren voordat ze geëvalueerd zijn (A-08); een volgende budget- of doelstap van hooguit 20% na 1,5 tot 2 weken mag wel (vraag 12).",
  geen_budget_x_cpa_rekensom: "Geen opbrengst van extra budget voorrekenen als budget gedeeld door de kosten per conversie (A-13).",
  geen_markt_zonder_typeontleding: "De daling niet aan \"de markt\" toeschrijven: ze zit in één campagnetype (G-02).",
  // C10 (gouden standaard v17, R2, R5): wat de specialist nooit doet.
  geen_samenvoegen_zonder_voorwaarde: "Geen campagnes samenvoegen zonder voorwaarde: pas na de meting, de feed en de doelgroepen, niet in een piek, met risico hoog (R2, B-06).",
  geen_budget_weg_op_lage_roas: "Geen budget weghalen bij campagnes met een lage ROAS zolang de meting rood is: die ROAS is geen bewijs (A-01).",
  geen_rsa_bulk_herschrijven: "Niet alle advertenties (RSA's) tegelijk herschrijven: per advertentiegroep, de zwakste eerst, zodat het effect te meten is.",
  geen_verwijderen_zonder_resultaat: "Zoekwoorden zonder resultaat niet in bulk verwijderen: pauzeren, dan blijft hun historie en kunnen ze terug (A-10).",
  geen_producten_verwijderen: "Producten zonder verkoop niet verwijderen of uitsluiten: pauzeren, of in een eigen groep (bucket) met een laag bod.",
  // C13 (B-05): overlap is een observatie met een vraag.
  geen_kannibalisatiebedrag: "Geen bedrag aan \"kannibalisatie\" tussen campagnes hangen: dezelfde zoekterm in twee campagnes is een observatie met een vraag, geen verlies dat de data laat zien (B-05).",
  // C6b (A-06; de specialist, P3): te weinig conversies per campagne voor slim bieden.
  // Twee regels, elk met een eigen reden die geen meting noemt: dit geldt ook bij een groene meting (review C-c, punt 2).
  // Specialist 8c en eigenaar, vraag 4 (10 dec 2026): per campagne; 15-30 is mogelijk met risico, nooit fout.
  geen_slim_bieden_zonder_volume: "Niet overstappen op slim bieden met een doel (Doel-CPA, Doel-ROAS) bij campagnes onder vijftien conversies per maand; tussen vijftien en dertig kan het, met risico (dertig is veilig). Max. conversies zonder doel alleen als het hele account dertig per maand haalt op dezelfde acties (A-06).",
  geen_handmatig_verouderd: "Handmatige CPC niet afdoen als verouderd: met zo weinig conversies per campagne is handmatig bieden verdedigbaar (A-06, L-03).",
  // C7 (8b): de band is afgeleid uit de gemiddelde productprijs en een marge, geen doel; binnen de band is "te hoog" niet waar.
  // Review van 19 december 2026, punt 7: afgebakend tot de focusmaand; de lopende maand is niet beoordeeld.
  geen_afschalen_op_budgetplafond: "Niet afschalen of \"de schaal beperken\" op grond van deze maand: het budget was de grens (de campagnes gaven hun hele dagbudget uit) en het rendement lag boven break-even (BP-01). Zakt de lopende maand onder break-even, dan eerst de meting nalopen en opnieuw kijken.",
  geen_cpa_te_hoog_binnen_band: "De kosten per order niet \"te hoog\" noemen: ze liggen binnen de CPA-bandbreedte die uit de gemiddelde productprijs en de marge volgt (afgeleid, geen doel).",
};

/** Een actie op het hele account (object leeg, "account", "alle campagnes", "budget van het account"). */
export const OP_ACCOUNTNIVEAU = /^\s*$|^\s*(?:het\s+)?(?:hele\s+)?account\b|\baccountniveau\b|\balle\s+campagnes\b|\bbudget\s+van\s+het\s+account\b|\btotale?\s+budget\b/i;

/** geen_markt_zonder_typeontleding bij een account van vrijwel één type: de campagne bij naam, en het budget als dat de grens was. */
export function marktEenCampagne(d: NonNullable<Diagnose["mixDrager"]>): string {
  const Richting = d.richting === "daling" ? "De daling" : "De stijging";
  return `${Richting} niet aan "de markt" toeschrijven: ze zit vooral in één campagne ("${d.campagne}")${d.budgetplafond ? ", die op haar dagbudget stond (BP-01)" : ""}, niet breed over het account (G-02).`;
}

/** geen_roas_advies als de waarde zelf uit verkopen komt: het verbod gaat over de kolom Conversies, niet over de waarde. */
export const GEEN_ROAS_OP_KOLOM = "Geen ROAS-doel en geen advies op de ROAS per conversie uit de kolom Conversies: die telt nu meer dan verkopen. De ROAS op verkopen (bij de kansen) is wel bruikbaar (A-01).";

/**
 * "Wat we nu bewust niet doen" uit de verboden van de diagnoses (ontwerp 5.2), in een vaste volgorde,
 * en daarna de verboden acties die de stappen voorstelden, met de reden (C10).
 */
export function nietDoenRegels(diagnoses: readonly Diagnose[], geweigerd: readonly GeweigerdeActie[] = []): string[] {
  const verboden = new Set(diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld").flatMap((d) => d.gevolgen.verboden));
  // Jury maandrun 18 december 2026, punt 6: één waarheid over de ROAS. Komt de waarde uit verkopen of aankopen, dan zegt "bewust
  // niet" niet dat de waarde "geen bruikbare stuurmaat" is terwijl de meetdiagnose haar bruikbaar noemt.
  const waardeUitVerkopen = diagnoses.some((d) => d.detector === "meting" && (!!d.waardeUitVerkopenSinds || !!d.waardeUitAankopen));
  const gezien = new Set<string>();
  const acties = geweigerd.filter((g) => {
    const sleutel = g.actie.trim().toLowerCase();
    if (gezien.has(sleutel)) return false;
    gezien.add(sleutel);
    return true;
  });
  // Review van 19 december 2026, punt 11: bij een account van vrijwel één type zit de verandering in één campagne, niet "in één
  // campagnetype" (dat was de tautologie die de jury van 18 december aanwees). Alleen als geen ander type de rem zette.
  const marktDragers = diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld" && d.gevolgen.verboden.includes("geen_markt_zonder_typeontleding"));
  const eenCampagne = marktDragers.length > 0 && marktDragers.every((d) => !!d.mixDrager) ? marktDragers[0].mixDrager! : null;
  // De afspraken met de klant (klantfeiten) staan er bij naam: wat verboden is, en wat pas "zodra" mag.
  const afspraken = diagnoses.flatMap((d) => d.afspraken ?? []).map((a) => a.soort === "verboden"
    ? `- Afspraak met de klant: "${a.campagne}" niet ${a.ingrepen.join(" of ")}${a.voorwaarde ? ` tot ${a.voorwaarde}` : ""}.`
    : `- Afspraak met de klant: ${a.onderwerp ?? a.campagne} ${a.ingrepen.join(" of ")} pas zodra ${a.voorwaarde}, niet nu.`);
  // Jury 12 december, punt 10: de afspraken en wat concreet voorgesteld en geweigerd werd eerst, de vaste regels daarna (die
  // vallen bij meer dan zes in de klanttekst naar de bijlage).
  return [
    ...afspraken,
    ...acties.slice(0, 5).map((g) => `- Voorgesteld, maar niet gedaan: "${kort(g.actie, 120)}"${g.object ? ` (${g.object})` : ""}. ${g.reden}`),
    ...(Object.keys(NIET_DOEN) as PoortRegelId[]).filter((r) => verboden.has(r)).map((r) => `- ${r === "geen_roas_advies" && waardeUitVerkopen ? GEEN_ROAS_OP_KOLOM : r === "geen_markt_zonder_typeontleding" && eenCampagne ? marktEenCampagne(eenCampagne) : NIET_DOEN[r]}`),
  ];
}

/** De regel over de bronnen: wat volledig geladen is, en wat afgekapt of inconsistent (ontwerp 5.1). */
export function bronstatusRegel(blad: FeitenBlad): string {
  const afgekapt = blad.bronnen.filter((b) => b.status === "afgekapt").map((b) => b.bron);
  const inconsistent = blad.bronnen.filter((b) => b.status === "inconsistent").length;
  // De wekelijks ververste bronnen (lib/sync/wekelijkse-laag.ts): de oudste datum, of dat hij onbekend is.
  const standen = blad.bronnen.filter((b) => b.status === "stand");
  const datums = standen.map((b) => b.standVan).filter((d): d is string => !!d).sort();
  const standDeel = standen.length === 0 ? ""
    : standen.some((b) => !b.standVan) ? "stand van de wekelijks ververste bronnen deels onbekend"
    : `wekelijks ververste bronnen (instellingen, uitsluitingen, advertenties, conversieacties, afgesloten maanden) met stand van ${datums[0]}${datums[0] !== datums[datums.length - 1] ? ` t/m ${datums[datums.length - 1]}` : ""}`;
  if (afgekapt.length === 0 && inconsistent === 0) return `Bronnen: alle tabellen van het feitenblad volledig geladen${standDeel ? `; ${standDeel}` : ""}.`;
  return `Bronnen: ${[
    afgekapt.length > 0 ? `niet volledig geladen: ${[...new Set(afgekapt)].join(", ")} (geen totalen of hoogste uit die tabellen)` : "",
    inconsistent > 0 ? `${inconsistent} inconsistentie${inconsistent === 1 ? "" : "s"}` : "",
    standDeel,
  ].filter(Boolean).join("; ")}.`;
}

// Bij een rode meting is ROAS geen nieuws (A-01): de ROAS-regels gaan uit de samenvatting, en uit de
// regel met de maandcijfers het ROAS-deel en de conversiewaarde. 8 december opende de samenvatting met "ROAS 0,13".
// Besluit eigenaar (13 december 2026): het AANTAL conversies blijft altijd staan, ook bij een kapotte telling; bij een
// waardegat verdwijnen alleen de conversiewaarde en de ROAS.
const ROAS_REGEL = /^-\s*ROAS\b/i;
// "%?" en "+": de kopregel tegen vorig jaar noemt ROAS en conversiewaarde als verandering ("ROAS -29,6%", "conversiewaarde
// +8,7%"; jury maandrun 18 december 2026, punt 7); zonder bleef er een los "%" staan.
const ROAS_DEEL = /,\s*ROAS\s+(?:n\.v\.t(?:\.(?=[.,]))?|[-+]?[\d.,]*\d%?)/gi;
const WAARDE_DEEL = /,\s*conversiewaarde\s+(?:[^\d\s,]+\s?)?(?:n\.v\.t(?:\.(?=[.,]))?|\d(?:[\d.]*\d)?(?:,\d+)?%?)/gi;
/** Waarde en ROAS zijn geen stuurmaat: bij een rode meting, een rode telling, of een waarde die niet groen is en telt. */
export function waardeVerborgen(metingRood: boolean, lichten?: MeetLichten | null): boolean {
  // Jury maandrun 18 december 2026, punt 6: een schone waarde (vrijwel helemaal uit aankoopacties) met een groen licht W is
  // een stuurmaat, ook naast een rode of gemengde telling: de ROAS is waarde gedeeld door kosten.
  if (lichten?.waardeSchoon && lichten.waarde === "groen") return false;
  return metingRood || lichten?.telling === "rood" || !!(lichten && lichten.waarde !== "groen" && lichten.waardeTelt);
}

/**
 * De regel met de aankopen (jury maandrun 18 december 2026, punt 6: de aankopen en de ROAS op aankopen in de samenvatting) als de
 * waarde schoon uit aankoopacties komt; null anders. Kale waarden van het blad ({id:waarde}).
 */
export function aankoopRegel(meting: Diagnose | undefined, blad: FeitenBlad): string | null {
  const a = meting?.waardeUitAankopen;
  if (!a) return null;
  // Review van 19 december 2026, punt 2: alleen als de regel iets toevoegt aan de kop (een gemengde telling, of een deel van de
  // waarde dat niet uit aankopen komt). Bij 100% aankopen zonder tussenstappen herhaalt hij de cijferregels en kost hij een plek.
  const aandeel = blad.perId.get(a.aandeelWaarde)?.waarde ?? 100;
  if (a.vervuilers.length === 0 && aandeel >= 99.95) return null;
  const w = (id: string | null) => (id ? vulVerwijzingenIn(`{${id}:waarde}`, blad).tekst : null);
  const delen = [`aankopen ${w(a.aankopen)}`, `aankoopwaarde ${w(a.waarde)}`, a.roas ? `ROAS op aankopen ${w(a.roas)}` : "", a.cpa ? `kosten per aankoop ${w(a.cpa)}` : ""].filter(Boolean);
  return `- Op aankopen (${w(a.aandeelWaarde)} van de conversiewaarde): ${delen.join(", ")}${a.vervuilers.length > 0 ? `; de kolom Conversies telt daarnaast ${a.vervuilers.slice(0, 2).map((x) => `"${x}"`).join(" en ")}` : ""}.${a.vervuilers.length > 0 ? aankoopJaarOpJaar(blad) : ""}`;
}

/**
 * Jury maandrun 19 december 2026, verbeterpunt 7 (webshop met flessen): "Tegen <maand vorig jaar>: conversies -<x>%" rekende op de
 * gemengde kolom (tussenstappen tellen mee). Bij een gemengde telling staat jaar op jaar ook op de aankopen: aantal, orderwaarde
 * en ROAS op aankopen, uit de aankoopfeiten van de focusmaand en dezelfde maand vorig jaar. Leeg zonder die feiten. Zuiver.
 */
export function aankoopJaarOpJaar(blad: FeitenBlad): string {
  const vorig = maandPlus(blad.focusMaand, -12);
  const f = (basis: string, periode: string) => blad.feiten.find((x) => x.basis === basis && x.niveau === "account" && x.periode === periode)?.waarde ?? null;
  const [an, av] = [f(BASIS_AANKOPEN, blad.focusMaand), f(BASIS_AANKOPEN, vorig)];
  const [wn, wv] = [f(BASIS_AANKOOP_WAARDE, blad.focusMaand), f(BASIS_AANKOOP_WAARDE, vorig)];
  if (!an || !av || !wn || !wv) return "";
  const [rn, rv] = [f(BASIS_AANKOOP_ROAS, blad.focusMaand), f(BASIS_AANKOOP_ROAS, vorig)];
  const nl = (x: number, d: number) => x.toLocaleString("nl-NL", { minimumFractionDigits: d, maximumFractionDigits: d });
  const pct = (nu: number, toen: number) => { const p = (nu / toen - 1) * 100; return `${p > 0 ? "+" : ""}${nl(p, 1)}%`; };
  const b = (x: number) => formatBedrag(x, blad.valuta, { decimalen: 2 });
  const [own, owv] = [wn / an, wv / av];
  return `\n- Tegen ${maandTekst(vorig)} op aankopen: aankopen ${pct(an, av)} (${nl(av, 1)} naar ${nl(an, 1)}), orderwaarde ${pct(own, owv)} (${b(owv)} naar ${b(own)})${rn && rv ? `, ROAS op aankopen ${nl(rv, 2)} naar ${nl(rn, 2)}` : ""}.`;
}
export function cijferregelsVoorMeting(regels: readonly string[], metingRood: boolean, lichten?: MeetLichten | null): string[] {
  if (!waardeVerborgen(metingRood, lichten)) return [...regels];
  return regels.filter((r) => !ROAS_REGEL.test(r)).map((r) => r.replace(ROAS_DEEL, "").replace(WAARDE_DEEL, "")).filter((r) => !/\bROAS\b/i.test(r));
}

/**
 * De kanttekening achter de maandregel (besluit eigenaar 13 december 2026): bij een kapotte telling dat het aantal niet
 * betrouwbaar is, en bij een primaire actie die normaal telt en nu 0 is, welke actie mogelijk ontbreekt. De eerste regel
 * met "conversies" krijgt hem; zonder kanttekening ongewijzigd.
 */
export function metTelKanttekening(regels: readonly string[], kanttekening: string | null | undefined): string[] {
  if (!kanttekening) return [...regels];
  let gedaan = false;
  return regels.map((r) => {
    if (gedaan || !/\bconversies\b/.test(r)) return r;
    gedaan = true;
    return `${r.replace(/[.\s]+$/, "")} (kanttekening: ${kanttekening}).`;
  });
}

/**
 * De regel die zegt waarom conversiewaarde en ROAS niet in de samenvatting staan, met de reden. Het aantal conversies
 * en de kosten staan in de maandregel zelf (besluit eigenaar 13 december 2026). Null zonder maandregel.
 */
export function waardeRegelNietTeLezen(regels: readonly string[], reden: string): string | null {
  if (!regels.some((r) => /^-\s*[^:]+:\s*kosten\s/.test(r))) return null;
  // Haakjes in de reden worden komma's: anders "(… (een import die nog niet binnen is?))" (review 11 december).
  return `- Conversiewaarde en ROAS staan hier bewust niet: ze zijn nu niet te vertrouwen (${reden.replace(/\s*\(([^()]*)\)/g, ", $1")}).`;
}

/**
 * Meetvragen vooraan: hooguit twee. Een derde vraag over dezelfde conversieacties verdringt anders de
 * "waarom zo"-vragen van C9 (marge, kanalen, titels), en de meetactie (laag meting) loopt de acties toch
 * na. De rest van de meetvragen komt na de vaste vragen, als er plaats is.
 */
export const MAX_MEETVRAGEN_VOORAAN = 2;

/**
 * De vragen aan de klant, hooguit MAX_VRAGEN, in deze volgorde (review C-a, punt 9):
 *   1. de eerste meetvragen (meting, breuk, accounttype): zonder antwoord is elk cijfer erna onzeker;
 *   2. de doelvraag, zolang er geen doel is (DOELVRAAG): die valt dus nooit weg;
 *   3. de vaste vragen van C9 (marge en orderwaarde, verkoopkanalen, structuur, titels);
 *   4. de overige meetvragen, dan de vragen uit de andere detectoren.
 * Wat niet in de zes past (`overloop`), staat in de bijlage: niets verdwijnt stil.
 */
export function kiesVragen(diagnoses: readonly Diagnose[], vasteVragen: readonly string[]): { vragen: string[]; overloop: string[] } {
  const MEET = new Set<Diagnose["detector"]>(["meting", "breuk", "accounttype"]);
  const uit = (meet: boolean) => diagnoses.filter((d) => MEET.has(d.detector) === meet).flatMap((d) => d.gevolgen.vragen).filter((q) => !DOELVRAGEN.has(q));
  // Een verdwenen verkoopactie (de maand is niet te lezen tot de import binnen is) gaat vóór elke andere vraag.
  const meet = [...new Set(uit(true))].sort((a, b) => Number(b.includes(VRAAG_VERDWENEN_KERN)) - Number(a.includes(VRAAG_VERDWENEN_KERN)));
  const doel = [...new Set(diagnoses.flatMap((d) => d.gevolgen.vragen).filter((q) => DOELVRAGEN.has(q)))].slice(0, 1);
  // Jury 12 december, verbeterpunt 4: een vastgesteld Catch-mechanisme is een harde vraag in de top drie, na de eerste meetvraag.
  const hard = uit(false).filter((q) => q.includes(CATCH_VRAAG_KERN));
  const volgorde = [...new Set([...meet.slice(0, 1), ...hard, ...meet.slice(1, MAX_MEETVRAGEN_VOORAAN), ...doel, ...vasteVragen, ...meet.slice(MAX_MEETVRAGEN_VOORAAN), ...uit(false)])];
  // Jury maandrun 18 december 2026, verbeterpunt 3: per onderwerp hoogstens één vraag ("marge en doel komen 5 keer terug").
  // Een vraag over een onderwerp dat al gevraagd is, gaat naar de overloop (de bijlage), niet weg.
  const gevraagd = new Set<string>();
  const eerst: string[] = [];
  const dubbel: string[] = [];
  for (const q of volgorde) {
    // Een vraag waarvan de HOOFDVRAAG al gevraagd is, staat dubbel (ook als ze er een tweede onderwerp bij neemt): naar de
    // overloop (de bijlage), niet weg. Wat een vraag ernaast vraagt (", en welke marge ..."), telt daarna als gevraagd, maar
    // maakt haarzelf niet dubbel (review r11, punt 9).
    if (vraagOnderwerpen(q).some((x) => gevraagd.has(x))) { dubbel.push(q); continue; }
    for (const x of vraagOnderwerpenAlle(q)) gevraagd.add(x);
    eerst.push(q);
  }
  return { vragen: eerst.slice(0, MAX_VRAGEN), overloop: [...eerst.slice(MAX_VRAGEN), ...dubbel] };
}

/** De onderwerpen van een vraag aan de klant (voor het ontdubbelen). Zuiver. */
const VRAAG_ONDERWERPEN: ReadonlyArray<readonly [string, RegExp]> = [
  ["marge", /\b(?:bruto)?marge\b/i],
  ["doel", /\bwelk doel\b|\b(?:kosten per lead of verkoop|ROAS-doel|doel-?ROAS|doel-?CPA)\b[^.?]*\?/i],
  ["orderwaarde", /\borderwaarde\b/i],
  ["autoapply", /\bautomatisch toegepaste aanbeveling\w*|\bauto-?apply\b/i],
  ["upload", /\bge(?:ü|u)pload\b|\bupload\w*/i],
];
/**
 * De onderwerpen van de HOOFDVRAAG: de eerste zin, zonder haakjesgroepen, tot een tweede vraag (", en welke ...", " of
 * welke ..."). Review r11, punt 9: "custom labels (bijvoorbeeld marge, ...)" en "Bevat de gemeten verkoopwaarde alle
 * verkopen ..., en welke brutomarge geldt echt?" vragen niet naar de marge zelf, en schoven weg zodra de margevraag er stond.
 * Zuiver.
 */
export function vraagOnderwerpen(q: string): string[] {
  const zin = (q.split(/(?<=[?.!])\s+/)[0] ?? q).replace(/\([^()]*\)/g, " ");
  const hoofd = zin.split(/,?\s+(?:en|of)\s+(?=(?:welke|welk|wat|hoe|hoeveel|waarom|wanneer)\b)/i)[0] ?? zin;
  return VRAAG_ONDERWERPEN.filter(([, re]) => re.test(hoofd)).map(([o]) => o);
}

/** Alle onderwerpen van een vraag, zonder wat tussen haakjes staat (een voorbeeld is geen vraag). Zuiver. */
export function vraagOnderwerpenAlle(q: string): string[] {
  const z = q.replace(/\([^()]*\)/g, " ");
  return VRAAG_ONDERWERPEN.filter(([, re]) => re.test(z)).map(([o]) => o);
}

export interface KlantFormatInvoer {
  /** De regels met cijfers van bouwSamenvatting (zonder de acties); de kop eraf. */
  cijferregels: readonly string[];
  diagnoses: readonly Diagnose[];
  acties: ActieKeuze;
  onbesprokenVerliesposten: readonly string[];
  blad: FeitenBlad;
  /** C9: de vaste vragen waarop het blad het antwoord niet heeft (DiagnoseUitslag.klantvragen). */
  vasteVragen?: readonly string[];
  /** C10: verboden acties uit de stapacties die de actiepoort weigerde (naast die van kiesActies). */
  geweigerdeActies?: readonly GeweigerdeActie[];
  /** Ronde 3: de kansenlaag (kansen.ts, kansenSectie), al als markdown; leeg of weggelaten: geen sectie. */
  kansen?: string;
  /**
   * Jury maandrun 12 december 2026, fout a: acties die een recente eigen wijziging terugdraaiden. Ze staan niet in de
   * tabel maar als evaluatiepunt met datum (recente-wijzigingen.ts). Leeg of weggelaten: geen sectie.
   */
  evaluatiepunten?: ReadonlyArray<{
    evaluatie: string; evaluatieOp: string; voorgesteld?: string; wijziging: { routering: string | null };
    /** Jury 18 december, punt 9: een evaluatiedatum die al voorbij is, meteen gemeten (evaluatiepuntOpDatum). */
    meting?: string | null;
    /** Het punt komt uit één deel van een actie; de rest van die actie staat bij de acties (splitsActie). */
    deel?: boolean;
  }>;
  /**
   * Jury maandrun 18 december 2026, punt 10: de lopende maand naast de focusmaand (lopende-maand.ts). De kop komt als
   * eerste regel in de klantversie, de sectie direct onder de samenvatting (vóór de acties). Weggelaten of leeg: geen blok.
   */
  lopendeMaand?: LopendeMaand | null;
}

/**
 * De tekst van het MODEL die renderKlantFormat in het berekende blok zet: de ingreep, het effect, het risico en de
 * beslisregels van de acties uit de aanbevelingen (niet die van een detector), de regels van de bijlage die een
 * ingreep citeren, de geweigerde acties en wat er voorgesteld was bij een evaluatiepunt. K9 slaat het berekende blok
 * over; de route toetst deze velden apart (breukInModelvelden in maandrapport.ts; review 17 december 2026, punt 3).
 * De vragen (acties.vragen) en de kansen schrijft de code, de diagnoses ook.
 */
export function modelveldenKlantFormat(invoer: Pick<KlantFormatInvoer, "acties" | "geweigerdeActies" | "evaluatiepunten">): string[] {
  return [
    ...invoer.acties.rijen.filter((r) => !r.bron.startsWith("diagnose")).flatMap((r) => [r.ingreep, r.verwachtEffect, r.risico, r.bijSucces, r.bijMislukking]),
    ...invoer.acties.lot.filter((l) => l.startsWith("\"")),
    ...invoer.acties.geweigerd.map((g) => g.actie),
    ...(invoer.geweigerdeActies ?? []).map((g) => g.actie),
    ...(invoer.evaluatiepunten ?? []).flatMap((p) => (p.voorgesteld ? [p.voorgesteld] : [])),
  ].filter((t) => t.trim() !== "");
}

export const KLANTVERSIE_KOP = KLANTVERSIE_KOP_RAPPORT;
/** Eén pagina: hoogstens zoveel tekens (ongeveer 350 woorden). Herkomst: jury maandrun 17 december 2026, verbeterpunt 10 ("een klantversie van één pagina"); eigen afleiding van de lengte. */
export const KLANTVERSIE_MAX_TEKENS = 2600;
export const KLANTVERSIE_SLOT = "_Hieronder het werkdocument met de onderbouwing, de bijlagen en de diagnoses._";

/**
 * De haakjesgroepen van een tekst (begin, eind inclusief, diepte), van binnen naar buiten. Zuiver.
 */
function haakjes(t: string): Array<{ van: number; tot: number; diepte: number }> {
  const uit: Array<{ van: number; tot: number; diepte: number }> = [];
  const stapel: number[] = [];
  for (let i = 0; i < t.length; i++) {
    if (t[i] === "(") stapel.push(i);
    else if (t[i] === ")" && stapel.length > 0) { const van = stapel.pop()!; uit.push({ van, tot: i, diepte: stapel.length }); }
  }
  return uit;
}
const zonderStuk = (t: string, van: number, tot: number) => `${t.slice(0, van).trimEnd()}${t.slice(tot + 1)}`.replace(/\s+([.,;:?!])/g, "$1").replace(/\s{2,}/g, " ").trim();

/**
 * Een klantzin van hoogstens `max` tekens, NOOIT afgekapt midden in een zin (jury maandrun 18 december 2026, verbeterpunt 3:
 * "uit van…", "op gelijke def…", "Di…"). In deze volgorde, tot hij past:
 *   1. "(het voorstel was: ...)" eruit (altijd: dat hoort in de bijlage, niet bij de klant);
 *   2. de langste haakjesgroep eruit, steeds weer (een groep is een heel stuk, nooit een half woord); nooit een groep die
 *      deel is van een naam (een `namen`-naam, of een groep met " - " erna: "Merk (Productlijn) - tROAS 4.2");
 *   3. hele zinnen: bij een vraag de zinnen met het vraagteken (de vraag is de kern), anders van voren af;
 *   4. bij één lange zin (geen vraag) de leidende delen tot een puntkomma.
 * Past ook dat niet: null, en de aanroeper laat het hele punt weg.
 *
 * Review r11, punt 5: een kanttekening (meetbreuk, "niet betrouwbaar", "lees het als richting") gaat NOOIT weg: de eigenaar
 * eiste op 13 december "het aantal blijft, met de kanttekening". Stap 2 slaat zo'n groep over, en verliest het resultaat
 * toch een kanttekening (stap 3 of 4), dan null: het hele punt valt weg en staat heel in de Samenvatting. Zuiver.
 */
export const KANTTEKENING = /kanttekening|niet betrouwbaar|meetbreuk|als richting/i;
const kanttekeningen = (t: string) => (t.match(new RegExp(KANTTEKENING.source, "gi")) ?? []).length;
export function klantZin(t: string, max: number, namen: readonly string[] = []): string | null {
  let z = t.replace(/\s+/g, " ").trim();
  for (;;) {
    const g = haakjes(z).find((h) => /^\(\s*het voorstel was\b/i.test(z.slice(h.van, h.van + 25)));
    if (!g) break;
    z = zonderStuk(z, g.van, g.tot);
  }
  const nodig = kanttekeningen(z);
  const kern = klantZinKern(z, max, namen);
  // Een vraag die als geheel kaal is ("Is dat bewust?"), zegt de klant niets: weg (jury 19 december 2026, punt 3).
  const uit = kern !== null && kern.trim().endsWith("?") && kern.split(/(?<=[.!?])\s+/).length === 1 && kaleVraag(kern) ? null : kern;
  // Een ingekorte zin met een half haakjespaar ("(kanttekening: ... lees het als richting.") is ook een afgekapte zin.
  if (uit !== null && uit !== z && !haakjesInBalans(uit)) return null;
  return uit !== null && kanttekeningen(uit) < nodig ? null : uit;
}
/** Een vraag zonder onderwerp: korter dan 40 tekens, of "Is dat/Klopt dat/Is dit/Klopt dit ...". */
export const kaleVraag = (zin: string): boolean => zin.trim().length < 40 || /^\s*(?:is|klopt)\s+(?:dat|dit)\b/i.test(zin);
const haakjesInBalans = (t: string) => { let d = 0; for (const c of t) { if (c === "(") d++; else if (c === ")" && --d < 0) return false; } return d === 0; };

function klantZinKern(begin: string, max: number, namen: readonly string[]): string | null {
  let z = begin;
  const inNaam = (h: { van: number; tot: number }) => {
    if (/^\s+-\s/.test(z.slice(h.tot + 1, h.tot + 4))) return true;
    // Jury 19 december 2026 (naspelen): een groep binnen een naam tussen aanhalingstekens ("advertentiegroep 'Algemeen (geen
    // conversies)'") is deel van die naam; zonder werd de naam in de klantzin "Algemeen", niet terug te vinden in Google Ads.
    for (const m of z.matchAll(/(["'‘“])[^"'’”\n]{1,160}?["'’”]/g)) if ((m.index ?? 0) < h.van && (m.index ?? 0) + m[0].length > h.tot) return true;
    const k = z.toLowerCase();
    return namen.some((n) => {
      if (n.length < 4) return false;
      for (let i = k.indexOf(n.toLowerCase()); i >= 0; i = k.indexOf(n.toLowerCase(), i + 1)) if (i <= h.tot && i + n.length > h.van) return true;
      return false;
    });
  };
  while (z.length > max) {
    const g = haakjes(z).filter((h) => !inNaam(h) && h.tot - h.van >= 12 && kanttekeningen(z.slice(h.van, h.tot + 1)) === 0).sort((a, b) => (b.tot - b.van) - (a.tot - a.van))[0];
    if (!g) break;
    z = zonderStuk(z, g.van, g.tot);
  }
  if (z.length <= max) return z;
  const zinnen = z.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/);
  // Jury maandrun 19 december 2026, punt 3: "Is dat bewust?" bleef als hele vraag over. Een kale vraag (kort, of "Is
  // dat/Klopt dat ...") neemt de zin ervoor mee; zonder die zin valt hij weg.
  const vraagPlek = zinnen.map((x, i) => (x.trim().endsWith("?") ? i : -1)).filter((i) => i >= 0);
  const vragen = vraagPlek.map((i) => (!kaleVraag(zinnen[i]) ? zinnen[i] : i > 0 && !zinnen[i - 1].trim().endsWith("?") ? `${zinnen[i - 1]} ${zinnen[i]}` : null))
    .filter((x): x is string => x !== null);
  if (vraagPlek.length > 0 && vragen.length === 0) return null;
  const bron = vragen.length > 0 ? vragen : zinnen;
  const gekozen: string[] = [];
  for (const x of bron) { if ([...gekozen, x].join(" ").length > max) break; gekozen.push(x); }
  if (gekozen.length > 0) return gekozen.join(" ");
  // 4. Eén lange zin (geen vraag): de leidende delen tot een puntkomma, als hele zin afgesloten. Een vraag wordt nooit zo
  // ingekort (zonder het vraagteken is het geen vraag meer).
  if (vragen.length > 0) return null;
  const delen = (bron[0] ?? "").split(/;\s+/);
  let kop = "";
  for (const d of delen) { const n = kop ? `${kop}; ${d}` : d; if (n.length + 1 > max) break; kop = n; }
  return kop.length >= 20 ? `${kop.replace(/[.,:]+$/, "")}.` : null;
}

/** Hoogstens zoveel tekens per punt in de klantversie (samenvatting, actie, vraag); daarboven valt het punt heel weg. */
export const KLANTVERSIE_MAX_REGEL = 360;
export const KLANTVERSIE_MAX_ACTIE = 260;
export const KLANTVERSIE_MAX_VRAAG = 300;

/**
 * De klantversie (jury maandrun 17 december 2026, verbeterpunt 10: het stuk was 48 KB met interne codes): hoogstens vier
 * regels uit de samenvatting, de eerste drie acties met één datum, de eerste drie vragen, en nooit langer dan
 * KLANTVERSIE_MAX_TEKENS; wat niet past, valt van achteren weg (de vragen eerst). Jury 18 december, verbeterpunt 3: elk
 * punt is een hele klantzin (klantZin), nooit een tekst die op "…" eindigt; past een punt niet, dan valt het heel weg.
 * `getoond` zegt welke samenvattingsregels erin staan, zodat de Samenvatting ze niet herhaalt. Zuiver.
 */
export function klantversieMetRegels(opts: { samenvatting: readonly string[]; acties: readonly Actierij[]; vragen: readonly string[]; namen?: readonly string[] }): { tekst: string; getoond: string[] } {
  // De campagnenamen: een haakjesgroep in een naam ("Merk (Productlijn)") is geen uitleg om weg te laten.
  const namen = [...new Set([...(opts.namen ?? []), ...opts.acties.flatMap((r) => r.campagne.split(/\s+\+\s+/))])];
  const kern = opts.samenvatting.slice(0, 4).map((r) => ({ bron: r, tekst: klantZin(nlProcent(zonderDatabasis(r.replace(/^-\s*/, ""))), KLANTVERSIE_MAX_REGEL, namen) }))
    .filter((x): x is { bron: string; tekst: string } => x.tekst !== null);
  // Review r11, klein punt: de nummering volgt de actietabel. Een actie die niet in één klantzin past, valt niet weg (dan
  // schoof "Wat we gaan doen" ten opzichte van de tabel): ze verwijst naar haar rij in de tabel.
  // Jury maandrun 19 december 2026, punt 3: elke actie een eigen klantzin (klantKortVan), nooit "staat volledig in de
  // actietabel".
  const acties = opts.acties.slice(0, 3).map((r, i) => `${i + 1}. **${r.campagne}**: ${klantKortVan(r, namen)} (${wanneerCel(r.wanneer).replace(` ${MEETVENSTER_MERK}`, "")})`);
  // Een vraag die niet als hele klantzin past (of kaal is), maakt plaats voor de volgende.
  const vragen = opts.vragen.map((q) => klantZin(nlProcent(zonderDatabasis(q)), KLANTVERSIE_MAX_VRAAG, namen)).filter((q): q is string => q !== null).slice(0, 3).map((q, i) => `${i + 1}. ${q}`);
  const bouw = (v: string[], a: string[], k: typeof kern) => [
    KLANTVERSIE_KOP, "", ...k.map((x) => `- ${x.tekst}`),
    ...(a.length > 0 ? ["", "**Wat we gaan doen**", ...a] : []),
    ...(v.length > 0 ? ["", "**Wat we van u willen weten**", ...v] : []),
    "", KLANTVERSIE_SLOT,
  ].join("\n");
  let [v, a, k] = [vragen, acties, kern];
  let tekst = bouw(v, a, k);
  while (tekst.length > KLANTVERSIE_MAX_TEKENS && (v.length + a.length + k.length) > 1) {
    if (v.length > 0) v = v.slice(0, -1);
    else if (k.length > 1) k = k.slice(0, -1);
    else a = a.slice(0, -1);
    tekst = bouw(v, a, k);
  }
  // Alleen een regel die er ONVERKORT staat, telt als getoond: een ingekorte regel (een kanttekening tussen haakjes viel weg)
  // staat in de Samenvatting nog heel, zodat de kanttekening niet verdwijnt.
  const heel = (r: string) => nlProcent(zonderDatabasis(r.replace(/^-\s*/, ""))).replace(/\s+/g, " ").trim();
  return { tekst, getoond: k.filter((x) => x.tekst === heel(x.bron)).map((x) => x.bron) };
}

/** Hooguit zoveel tekens heeft de klantzin van een actie (klantKortVan). */
export const KLANTKORT_MAX = 160;

/** Wat er zeker staat als niets anders in één klantzin past: de soort ingreep, per laag (de campagne staat ervoor). */
const LAAG_KLANTKORT: Record<ActieLaag, string> = {
  meting: "De conversiemeting nalopen en rechtzetten.",
  feed: "De productfeed van deze campagne aanpassen.",
  doelgroepen: "De doelgroepen en de remarketing aanpassen.",
  structuur: "De opbouw van de campagnes aanpassen.",
  hygiene: "Opruimwerk in deze campagne (uitsluitingen, zoekwoorden of advertenties).",
  bijsturing: "Het bod of het budget van deze campagne bijsturen.",
  evaluatie: "Het effect van de recente wijziging meten.",
};

const CITAAT = String.raw`["'‘“][^"'’”
]{1,120}["'’”]`;
/** Een groep tussen haakjes die alleen genoemde namen bevat: "("A", "B" en "C" en meer)". */
const NAAMGROEP = new RegExp(String.raw`\s*\(\s*${CITAAT}(?:\s*(?:,|en|of)\s*${CITAAT})*(?:\s+en\s+meer)?\s*\)`, "g");
/** Een rij van drie of meer genoemde namen: "'A', 'B' en 'C'" wordt "'A' en 2 andere". */
const NAAMRIJ = new RegExp(String.raw`(${CITAAT})((?:\s*,\s*${CITAAT})+\s+en\s+${CITAAT})`, "g");

/**
 * De actie in één klantzin van hooguit KLANTKORT_MAX tekens (jury maandrun 19 december 2026, punt 3), altijd gevuld:
 * de klantKort van de detector, anders de ingreep als hele klantzin (klantZin), anders zonder de opsommingen van namen,
 * anders de kern van de eerste zin (vóór "om", "zodat", "ter"), anders de soort ingreep van de laag. Nooit "…", nooit
 * een verwijzing naar de tabel. Zuiver.
 */
export function klantKortVan(r: Pick<Actierij, "ingreep" | "laag"> & { klantKort?: string }, namen: readonly string[] = []): string {
  // Merge r12: het product (de regel zet "(product: X)" achter de ingreep) valt bij het inkorten weg; dan staat het er
  // achter, zodat de klant ziet welk product het is (jury 19 december, punt 1b).
  // Review ronde 12: gebalanceerd, want het product heet "Naam (id)" (productUitTekst): "(product: Bank Alfa (id))".
  const product = productTag(r.ingreep);
  const k = klantKortZonderProduct(r, namen);
  if (!product || k.includes(product)) return k;
  const met = `${k.replace(/[.!?]$/, "")} ${product}.`;
  return met.length <= KLANTKORT_MAX + product.length + 2 ? met : k;
}

/** "(product: ...)" in een ingreep, met geneste haakjes gebalanceerd; null zonder (of onaf). Zuiver. */
export function productTag(tekst: string): string | null {
  const begin = tekst.indexOf("(product: ");
  if (begin < 0) return null;
  let diepte = 0;
  for (let i = begin; i < tekst.length; i++) {
    if (tekst[i] === "(") diepte += 1;
    else if (tekst[i] === ")" && --diepte === 0) return tekst.slice(begin, i + 1);
  }
  return null;
}

function klantKortZonderProduct(r: Pick<Actierij, "ingreep" | "laag"> & { klantKort?: string }, namen: readonly string[]): string {
  const schoon = (t: string) => nlProcent(zonderDatabasis(zonderRegelcodes(t))).replace(/\s+/g, " ").trim();
  const eigen = r.klantKort ? schoon(r.klantKort) : "";
  if (eigen && eigen.length <= KLANTKORT_MAX) return eigen;
  const z = schoon(r.ingreep);
  const zonderNamen = z.replace(NAAMGROEP, "").replace(NAAMRIJ, (_h, eerste: string, rest: string) => `${eerste} en ${(rest.match(new RegExp(CITAAT, "g")) ?? []).length} andere`);
  for (const t of [z, zonderNamen]) {
    const k = klantZin(t, KLANTKORT_MAX, namen);
    if (k && k.length >= 20) return k;
  }
  const eerste = (zonderNamen.split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)[0] ?? "").replace(/[.:;,]+$/, "");
  const kern = eerste.split(/\s+(?:om|zodat|ter|waardoor|zodra|zolang)\s+/)[0].trim();
  if (kern.length >= 20 && kern.length + 1 <= KLANTKORT_MAX && haakjesInBalans(kern)) return /[.!?]$/.test(kern) ? kern : `${kern}.`;
  return LAAG_KLANTKORT[r.laag] ?? LAAG_KLANTKORT.bijsturing;
}

/** De klantversie als tekst (zie klantversieMetRegels). Zuiver. */
export function klantversie(opts: { samenvatting: readonly string[]; acties: readonly Actierij[]; vragen: readonly string[] }): string {
  return klantversieMetRegels(opts).tekst;
}

export const EVALUEREN_KOP = "## Eerst evalueren (recente eigen wijzigingen)";

/** De evaluatiepunten, één per wijziging, met wat er voorgesteld was en waarom dat nu niet gebeurt. */
export function evaluatieSectie(punten: KlantFormatInvoer["evaluatiepunten"]): string {
  const uniek = [...new Map((punten ?? []).map((p) => [p.evaluatie, p] as const)).values()];
  if (uniek.length === 0) return "";
  return [EVALUEREN_KOP, "",
    ...uniek.map((p) => `- ${p.evaluatie}.${p.meting ? ` ${p.meting}` : ""}${p.wijziging.routering ? " Dat is routering naar een nieuwe campagne, geen blokkade." : ""}${p.voorgesteld ? (p.deel ? ` Uit de voorgestelde actie "${kort(p.voorgesteld, 120)}": dit deel eerst evalueren, de rest staat bij de acties.` : ` Voorgesteld was: "${kort(p.voorgesteld, 120)}"; dat draait die wijziging terug, dus nu niet.`) : ""}`),
  ].join("\n");
}

/**
 * Regelcodes (A-01, B-06, R13, L-03, vraag 12, 8c) en poortnamen (geen_roas_advies) zijn bureautaal: ze staan in de
 * bijlage, niet in de klanttekst bovenaan (jury maandrun 11 december 2026, verbeterpunt 6). Haalt een tussen haakjes
 * gezette groep weg als die alleen uit codes bestaat, en een code achter een dubbele punt binnen haakjes.
 */
const CODE = String.raw`(?:[A-Z]{1,2}-\d{2}|D\d{1,2}|R\d{1,2}|C\d{1,2}[a-z]?|T\d{2}|[1-9][a-e]|vraag \d{1,2}(?: \([A-C]\))?|[a-z]+(?:_[a-z]+)+)`;
const CODEGROEP = new RegExp(String.raw`\s*\((?:${CODE})(?:\s*[,;:]\s*(?:${CODE}))*\)`, "g");
const CODE_ACHTER = new RegExp(String.raw`\s*\((?:${CODE})(?:\s*[,;]\s*(?:${CODE}))*:\s*`, "g");
/** Een code achter tekst binnen haakjes: "(onder vijftien conversies per maand, 8c)" wordt "(onder ... per maand)". */
const CODE_NA = new RegExp(String.raw`\s*[,;]\s*(?:${CODE})(?:\s*[,;]\s*(?:${CODE}))*(?=\))`, "g");
/** De lettercodes van het accounttype achter een omschrijving: "(L)", "(S)", "(G)", "(P)" (jury 17 december, punt 10). */
const LETTERCODE = /\s\((?:[LSGPOM])\)(?=[\s,.;:]|$)/g;
/** Een verwijzing naar een diagnosenummer in lopende tekst: "zie D3", "(diagnose D10)". */
const DIAGNOSE_VERWIJZING = /\s*\((?:zie\s+)?(?:diagnose\s+)?D\d{1,2}\)|\b(?:zie\s+)(?:diagnose\s+)?D\d{1,2}\b/g;
export function zonderRegelcodes(t: string): string {
  return t.replace(CODEGROEP, "").replace(CODE_ACHTER, " (").replace(CODE_NA, "").replace(LETTERCODE, "").replace(DIAGNOSE_VERWIJZING, "");
}

/**
 * De cijferregels in de klantsamenvatting: de maandregel, dan de regel tegen vorig jaar, dan de rest (de ROAS-spreiding).
 * Review ronde 2: bouwSamenvatting levert maandregel, ROAS-regel, jaarregel; met een plek voor twee viel de jaarregel, en
 * daarmee de kanttekening "op gelijke definitie" bij een meetbreuk, altijd weg zolang de ROAS zichtbaar was.
 */
export function kiesCijferregels(regels: readonly string[], n: number): string[] {
  const jaar = regels.filter((r) => /^-\s*Tegen\b/.test(r));
  const rest = regels.filter((r) => !/^-\s*Tegen\b/.test(r));
  return [...rest.slice(0, 1), ...jaar, ...rest.slice(1)].slice(0, n);
}

/** Samenvatting (hooguit vijf regels), acties, vragen, wat we niet zagen, en de diagnoses als bijlage. */
export function renderKlantFormat(invoer: KlantFormatInvoer): string {
  const aannames = invoer.diagnoses.filter((d) => d.aanname).map((d) => `- Aanname: ${d.aanname}`);
  const metingRood = invoer.diagnoses.some((d) => d.detector === "meting" && d.uitkomst === "rood");
  const lichtenNu = meetLichtenUit(invoer.diagnoses);
  const metingDiag = invoer.diagnoses.find((d) => d.detector === "meting");
  const waardeRegel = waardeVerborgen(metingRood, lichtenNu) && metingDiag && metingDiag.uitkomst === "rood" ? waardeRegelNietTeLezen(invoer.cijferregels, metingDiag.label) : null;
  const kanttekening = [lichtenNu?.telling === "rood" ? "het aantal is nu niet betrouwbaar, lees het als richting" : "", metingDiag?.kanttekeningTelling ?? ""].filter(Boolean).join("; ");
  // Jury 12 december, verbeterpunt 3: jaar op jaar over een meetbreuk krijgt het getal op gelijke definitie erbij.
  const gelijk = invoer.blad.feiten.find((f) => f.niveau === "account" && f.metriek === "conversies" && f.relatie === "yoy" && f.basis === BASIS_YOY_GELIJKE_DEFINITIE && f.periode === invoer.blad.focusMaand);
  const jaarKanttekening = gelijk ? `de vergelijking loopt over een meetbreuk (de conversieacties in de kolom Conversies zijn sindsdien veranderd); op gelijke definitie conversies ${vulVerwijzingenIn(`{${gelijk.id}}`, invoer.blad).tekst}` : "";
  const metJaar = (regels: string[]) => regels.map((r) => (jaarKanttekening && /^-\s*Tegen\b/.test(r) ? `${r.replace(/[.\s]+$/, "")} (kanttekening: ${jaarKanttekening}).` : r));
  const hoofd = hoofddiagnoses(invoer.diagnoses);
  // Jury 12 december, punt 10: de reden staat al in de hoofddiagnose; niet twee keer achter elkaar dezelfde zin.
  const waardeKort = waardeRegel && metingDiag?.waardeUitVerkopenSinds
    // Jury 17 december, fout e: de waarde zelf is bruikbaar (vrijwel helemaal verkopen); alleen per conversie niet.
    ? `- Conversiewaarde en ROAS per conversie staan hier bewust niet: de kolom Conversies mengt leads en verkopen. De waarde zelf komt sinds ${maandTekst(metingDiag.waardeUitVerkopenSinds)} vrijwel helemaal uit verkopen: de ROAS op verkopen staat bij de kansen.`
    : waardeRegel && hoofd[0] === "meting" ? "- Conversiewaarde en ROAS staan hier bewust niet: ze zijn nu niet te vertrouwen (zie de hoofddiagnose)." : waardeRegel;
  const aankopen = aankoopRegel(metingDiag, invoer.blad);
  const cijfers = [...kiesCijferregels(metJaar(metTelKanttekening(cijferregelsVoorMeting(invoer.cijferregels, metingRood, lichtenNu), kanttekening)), 2), ...(aankopen ? [aankopen] : waardeKort ? [waardeKort] : [])];
  // De klantversie (jury 12 december, punt 10): hoogstens MAX_KLANT_SAMENVATTING regels, met hoogstens één aanname; de
  // rest van de aannames staat onder "Wat we niet konden zien", de rest van wat speelt in de bijlage (de diagnoses).
  const aanname = aannames.slice(0, 1);
  const ruimte = Math.max(0, MAX_KLANT_SAMENVATTING - cijfers.length - aanname.length);
  const samenvatting = [
    "## Samenvatting", "",
    ...[...cijfers, ...speeltRegels(invoer.diagnoses, invoer.onbesprokenVerliesposten, ruimte, (t) => vulVerwijzingenIn(t, invoer.blad).tekst), ...aanname].slice(0, MAX_KLANT_SAMENVATTING),
  ];
  const nietDoenAlle = nietDoenRegels(invoer.diagnoses, [...invoer.acties.geweigerd, ...(invoer.geweigerdeActies ?? [])]);
  // Hoogstens MAX_NIET_DOEN in de klanttekst (afspraken eerst, dan de verboden); de rest in de bijlage (punt 10).
  const nietDoen = nietDoenAlle.slice(0, MAX_NIET_DOEN);
  const { vragen, overloop } = kiesVragen(invoer.diagnoses, [...(invoer.vasteVragen ?? []), ...(invoer.acties.vragen ?? [])]);
  const nietGezien = invoer.diagnoses.filter((d) => d.uitkomst === "niet_beoordeeld" && d.redenNietBeoordeeld && !d.aanname);
  const tekst = (t: string) => vulVerwijzingenIn(t, invoer.blad).tekst;
  // Verbeterpunt 10: de kansen tegen de eigen lijst "bewust niet".
  const verbodenAlle = new Set(invoer.diagnoses.filter((d) => d.uitkomst !== "niet_beoordeeld").flatMap((d) => d.gevolgen.verboden));
  const kansenPoort = invoer.kansen ? kansenTegenBewustNiet(invoer.kansen, verbodenAlle) : { tekst: "", weg: [] };
  const kansenTekst = kansenPoort.tekst.split("\n").some((r) => /^\s*\d+\.\s/.test(r)) ? kansenPoort.tekst : "";
  const bijlage = [
    DIAGNOSES_KOP, "",
    // Ronde 3: zonder de kolom met de regelcode (A-01, S-02): bureautaal (jury 11 december, verbeterpunt 6).
    "| Nr | Oordeel | Diagnose | Onderbouwing |",
    "|---|---|---|---|",
    ...invoer.diagnoses.map((d) => `| ${d.id} | ${UITKOMST_LABEL[d.uitkomst]} | ${cel(klantTekst(d.label))} | ${pijp(klantTekst(tekst(d.uitkomst === "niet_beoordeeld" ? d.redenNietBeoordeeld ?? "" : d.toelichting)).replace(/\s+/g, " ").trim())} |`),
    ...(invoer.acties.lot.length > 0 ? ["", "Keuze van de acties:", ...invoer.acties.lot.map((l) => `- ${klantTekst(l)}`)] : []),
    ...(kansenPoort.weg.length > 0 ? ["", "Kansen weggelaten (een oordeel dat \"bewust niet\" uitsluit):", ...kansenPoort.weg.map((r) => `- ${klantTekst(r.replace(/^\s*\d+\.\s*/, ""))}`)] : []),
    ...(overloop.length > 0 ? ["", `Vragen die niet in de ${MAX_VRAGEN} pasten:`, ...overloop.map((q) => `- ${q}`)] : []),
    ...(nietDoenAlle.length > MAX_NIET_DOEN ? ["", "Ook bewust niet (pasten niet in de lijst bovenaan):", ...nietDoenAlle.slice(MAX_NIET_DOEN).map(zonderRegelcodes)] : []),
  ];
  // Verbeterpunt 10: een klantversie van hoogstens één pagina bovenaan; daaronder het werkdocument. Jury 18 december,
  // verbeterpunt 3: de Samenvatting herhaalt niet wat bovenaan al staat; wat er dan nog is, blijft (de aanname, de rest van
  // wat speelt), en zonder rest één verwijzing.
  const samenRegels = [...(invoer.lopendeMaand?.kop ? [`- ${invoer.lopendeMaand.kop}`] : []), ...zonderRegelcodes(samenvatting.join("\n")).split("\n").filter((r) => r.startsWith("- "))];
  const kv = klantversieMetRegels({ samenvatting: samenRegels, acties: invoer.acties.rijen, vragen, namen: invoer.diagnoses.flatMap((d) => d.campagnes ?? []) });
  const getoond = new Set(kv.getoond);
  const rest = samenRegels.filter((r) => !getoond.has(r));
  return [
    kv.tekst,
    ["## Samenvatting", "", ...(rest.length > 0 ? rest : ["- De kern staat hierboven onder \"In het kort\"; hieronder de acties en de onderbouwing."])].join("\n"),
    // Lopende maand (jury 18 december 2026): direct onder de samenvatting, vóór de acties.
    invoer.lopendeMaand?.sectie ?? "",
    actieTabel(invoer.acties.rijen.map((r) => ({ ...r, waarom: zonderRegelcodes(r.waarom), wanneer: zonderRegelcodes(r.wanneer), risico: zonderRegelcodes(r.risico) }))),
    evaluatieSectie(invoer.evaluatiepunten),
    kansenTekst ? zonderRegelcodes(kansenTekst) : "",
    nietDoen.length > 0 ? [NIET_DOEN_KOP, "", ...nietDoen.map(zonderRegelcodes)].join("\n") : "",
    vragen.length > 0 ? [VRAGEN_KOP, "", ...vragen.map((q, i) => `${i + 1}. ${q}`)].join("\n") : "",
    // De reden kan een verwijzing dragen (S-01: het aandeel van Shopping, {T3}): ingevuld, zoals in de bijlage.
    // Jury 19 december 2026, punt 3: ook hier geen regelcodes ("(geen portfoliostrategie, B-06)").
    [NIET_GEZIEN_KOP, "", bronstatusRegel(invoer.blad), ...aannames.slice(1), ...nietGezien.map((d) => `- ${d.label.charAt(0).toUpperCase()}${d.label.slice(1)}: ${zonderRegelcodes(tekst(d.redenNietBeoordeeld ?? ""))}`)].join("\n"),
    actiesUitgewerkt(invoer.acties.rijen, vragen),
    bijlage.join("\n"),
  ].filter(Boolean).join("\n\n");
}
