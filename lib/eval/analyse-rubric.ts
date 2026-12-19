// De beoordelingsschaal voor een analyse van een ECHT account (fase 0 van "analysekwaliteit naar 8+").
//
// ── WAAROM DIT ER MOET ZIJN ─────────────────────────────────────────────────
//
// De eerste echte maandanalyse (gads-3905031513, november 2026, run van 8 december) kreeg van de
// jury 3,5 en van zichzelf 8,7 en 9,2 ("Red flags: Geen"). Bijna alle losse cijfers klopten tot op
// de cent, maar het hoofdverhaal ("acute breuk in november") bestond niet in de eigen dertien
// maanden data, de aanbevelingen gingen over "Account: Account", een datagat van onze sync werd de
// klant aangerekend als kapotte Merchant Center-koppeling, en "CPA 86,0% stijgt t.o.v. vorige maand"
// was in werkelijkheid de afstand tot het accountgemiddelde (de CPA daalde 31,4%).
//
// Een gewogen gemiddelde van onderdelen laat zo'n analyse op een 6 of 7 uitkomen: leesbaar, veel
// juiste cijfers, veel acties. Daarom eerst PLAFONDS: een fout van deze soort zet een harde
// bovengrens, hoe goed de rest ook is. Een analyse met een verkeerde hoofddiagnose is geen 7 omdat
// hij netjes geschreven is.
//
// ── DE SCHAAL ───────────────────────────────────────────────────────────────
//
// Vijf onderdelen, elk 0-10, gewogen (som 1):
//   diagnose      0,30  klopt het hoofdverhaal met de data over de hele reeks, niet alleen de maand?
//   volledigheid  0,20  dekt hij de checklist van een senior (SENIOR_CHECKLIST hieronder)?
//   acties        0,25  juist en concreet: campagne, ingreep, onderbouwing, verwacht effect
//   prioritering  0,15  staat het belangrijkste bovenaan, en spreekt de top de stappen niet tegen?
//   leesbaarheid  0,10  kan de klant het lezen: kort, een taal, een getalnotatie, geen interne velden
//
// Plafonds (het laagste dat geldt, wint):
//   getalfout          5  een fout of verkeerd gelabeld getal (ander label, andere periode, andere richting)
//   hoofddiagnose_fout 4  de hoofddiagnose is fout
//   hoofddiagnose_onvolledig
//                      6  de eerste hoofddiagnose klopt, maar een tweede die de data draagt ontbreekt
//                         (gouden standaard van een meubelwebshop, 9 december 2026: de meting gevonden,
//                         de versnippering niet; tegen de specialist "niet fout, maar onvolledig")
//   actie_onvolledig   6  een actie zonder campagne, onderbouwing of verwacht effect
//   datagat_als_feit   5  een gat in ONZE data gepresenteerd als feit over het account
//   onjuist_advies     5  een concreet advies dat onjuist of schadelijk is ("zondag +20%" op twee
//                         orders, opschalen op de CPA van leads met een vaste waarde)
//   valuta_fout        5  bedragen in een andere valuta dan die van het account, of benchmarks in een
//                         andere valuta
//   tegenstrijdig_of_niet_klantwaardig
//                      6  aanbevelingen die de eigen stappen tegenspreken, of hetzelfde advies vijf
//                         keer herhaald: zo gaat het niet naar een klant
//   volledigheid_onder_grens
//                    7,5  AUTOMATISCH: volledigheid onder VOLLEDIGHEID_MIN_VOOR_8 (7). Zonder dit kon
//                         een analyse die 60% van de checklist mist met 9 op de rest een 8,0 halen.
//
// Waarom de laatste vier. De jury vond elk van die fouten op zich genoeg om de analyse niet te
// versturen, maar als onderdeel wegen ze bijna niets: valuta is 1 van de 12 checklistpunten, dus
// ~0,17 van het eindcijfer. Nagerekend zonder deze plafonds: diagnose 9, volledigheid 8, acties 7,
// prioritering 8, leesbaarheid 8 geeft 8,1, ook met overal het verkeerde valutateken en een
// schadelijk advies erin.
//
// Een plafond geldt alleen met bewijs (een citaat of een verwijzing naar de data): een plafond
// zonder bewijs is over een maand niet meer van een vergissing te onderscheiden. Kandidaten komen
// ook uit de cijfercontrole (lib/eval/cijfercontrole.ts): elk NIET GEVONDEN getal (verkeerd gelabeld
// of niet herleidbaar) is een kandidaat voor getalfout, en een alarmwoord ("acuut", "breuklijn")
// terwijl de maand binnen de spreiding van de twaalf maanden ervoor ligt is een kandidaat voor
// hoofddiagnose_fout (acuutZonderUitschieter). De beoordelaar bevestigt: de detector raadt labels.
//
// Zuiver en zonder IO. Getest in lib/eval/__analyse_rubric_test.ts.

import { isOntkend } from "@/lib/analysis/maandreeks";

export type RubricOnderdeel = "diagnose" | "volledigheid" | "acties" | "prioritering" | "leesbaarheid";

export const RUBRIC_GEWICHTEN: Readonly<Record<RubricOnderdeel, number>> = {
  diagnose: 0.3,
  volledigheid: 0.2,
  acties: 0.25,
  prioritering: 0.15,
  leesbaarheid: 0.1,
};

export const RUBRIC_ONDERDELEN = Object.keys(RUBRIC_GEWICHTEN) as RubricOnderdeel[];

export type PlafondSoort =
  | "getalfout" | "hoofddiagnose_fout" | "hoofddiagnose_onvolledig" | "actie_onvolledig" | "datagat_als_feit"
  | "onjuist_advies" | "valuta_fout" | "tegenstrijdig_of_niet_klantwaardig" | "volledigheid_onder_grens";

export const PLAFONDS: Readonly<Record<PlafondSoort, { max: number; omschrijving: string }>> = {
  getalfout: { max: 5, omschrijving: "een fout of verkeerd gelabeld getal" },
  hoofddiagnose_fout: { max: 4, omschrijving: "een verkeerde hoofddiagnose" },
  // Tussen fout (4) en de grens voor een 8: wie de helft van het hoofdverhaal mist, stuurt de klant op de
  // helft van de problemen. Beter dan een foute diagnose, maar nooit meer dan voldoende.
  hoofddiagnose_onvolledig: { max: 6, omschrijving: "de eerste hoofddiagnose klopt, een tweede ontbreekt" },
  actie_onvolledig: { max: 6, omschrijving: "een actie zonder campagne, onderbouwing of verwacht effect" },
  datagat_als_feit: { max: 5, omschrijving: "een datagat gepresenteerd als feit over het account" },
  onjuist_advies: { max: 5, omschrijving: "een concreet advies dat onjuist of schadelijk is" },
  valuta_fout: { max: 5, omschrijving: "bedragen of benchmarks in een andere valuta dan die van het account" },
  tegenstrijdig_of_niet_klantwaardig: { max: 6, omschrijving: "aanbevelingen die de stappen tegenspreken of herhaald staan" },
  volledigheid_onder_grens: { max: 7.5, omschrijving: "volledigheid onder de grens voor een 8" },
};

/**
 * Onder deze volledigheid is een 8 of hoger niet haalbaar (plafond volledigheid_onder_grens, 7,5).
 * Een analyse die de helft van wat een senior verwacht overslaat, is geen goede analyse omdat de
 * andere helft netjes is.
 */
export const VOLLEDIGHEID_MIN_VOOR_8 = 7;

/**
 * Wat een senior PPC'er in een maandanalyse van een echt Google Ads-account verwacht. Opgesteld uit
 * de jury van 8 december (punt 4, "wat mist"); algemeen geformuleerd, niet voor een klant. Een item
 * dat voor een account niet van toepassing is (geen Shopping, geen showroom), telt niet mee.
 */
export const SENIOR_CHECKLIST = [
  { id: "meting", vraag: "Conversieaudit: wat telt als primaire conversie, vaste of dynamische waarde, waarde per conversie over de reeks" },
  { id: "reeks", vraag: "De maand in de reeks van 12-13 maanden en jaar op jaar, met de spreiding, voordat iets 'acuut' heet" },
  { id: "verklaring_mix", vraag: "Een verschuiving verklaard per campagnetype of eigen keuze voordat 'de markt' de schuld krijgt" },
  { id: "biedstrategie", vraag: "Biedstrategie per campagne naast de conversiekwaliteit (bieden op leads, op waarde, handmatig)" },
  { id: "shopping_feed", vraag: "Shopping en feed: afkeuringen, productprestaties, bieden" },
  { id: "dode_campagnes", vraag: "Campagnes die aan staan maar niet of nauwelijks uitgeven" },
  { id: "recente_wijzigingen", vraag: "Recente wijzigingen van de klant geevalueerd in plaats van opnieuw geadviseerd" },
  { id: "geo", vraag: "Geo en locatie-intentie (plaatsnamen, 'near me', showroomgebied)" },
  { id: "seizoen", vraag: "Seizoen en piekperiodes expliciet afgewogen" },
  { id: "segmenten_volume", vraag: "Apparaat- en uuradvies alleen over meerdere maanden, op waarde en met genoeg orders" },
  { id: "valuta", vraag: "Bedragen in de valuta van het account, zonder benchmarks in een andere valuta" },
  { id: "samenvatting", vraag: "Een korte samenvatting bovenaan met hooguit 5 acties: campagne, ingreep, eigenaar, datum, verwacht effect" },
] as const;

export type ChecklistId = (typeof SENIOR_CHECKLIST)[number]["id"];
export type ChecklistDekking = "ja" | "half" | "nee" | "nvt";

/**
 * Het cijfer voor volledigheid uit de checklist: ja telt 1, half 0,5, nee 0, nvt telt niet mee.
 * Een ontbrekend item telt als nee: wat niet beoordeeld is, is niet gedekt. Null als alles nvt is.
 */
export function volledigheidsCijfer(dekking: Partial<Record<ChecklistId, ChecklistDekking>>): number | null {
  let teller = 0;
  let noemer = 0;
  for (const item of SENIOR_CHECKLIST) {
    const d = dekking[item.id] ?? "nee";
    if (d === "nvt") continue;
    noemer += 1;
    teller += d === "ja" ? 1 : d === "half" ? 0.5 : 0;
  }
  return noemer === 0 ? null : (10 * teller) / noemer;
}

function rond1(n: number): number {
  return Math.round(n * 10) / 10;
}

export interface PlafondOverschrijding {
  soort: PlafondSoort;
  /** Citaat of verwijzing naar de data. Verplicht: een plafond zonder bewijs wordt geweigerd. */
  bewijs: string;
}

export interface RubricBeoordeling {
  onderdelen: Record<RubricOnderdeel, number>;
  overschrijdingen: PlafondOverschrijding[];
}

export interface RubricUitslag {
  /** Het gewogen gemiddelde van de onderdelen, zonder plafond. */
  gewogen: number;
  /** Het laagste plafond dat geldt, of null zonder overschrijdingen. */
  plafond: number | null;
  /** De plafondsoorten die dat laagste plafond zetten (er kunnen er meer even laag zijn). */
  bindend: PlafondSoort[];
  /** Het eindcijfer: het minimum van gewogen en plafond, op een decimaal. */
  eind: number;
  /** Per plafondsoort hoe vaak hij is vastgesteld. */
  perSoort: Partial<Record<PlafondSoort, number>>;
}


/**
 * Het eindcijfer van een analyse. Gooit bij een onderdeel dat ontbreekt of buiten 0-10 valt, en bij
 * een overschrijding zonder bewijs: een stil ontbrekend onderdeel zou als 0 of als "niet meegewogen"
 * gelezen kunnen worden, en beide veranderen de uitslag zonder dat iemand het ziet.
 */
export function beoordeelAnalyse(b: RubricBeoordeling): RubricUitslag {
  let gewogen = 0;
  for (const o of RUBRIC_ONDERDELEN) {
    const c = b.onderdelen[o];
    if (typeof c !== "number" || !Number.isFinite(c) || c < 0 || c > 10) {
      throw new Error(`analyse-rubric: onderdeel ${o} moet een cijfer van 0 tot 10 zijn, kreeg ${String(c)}`);
    }
    gewogen += c * RUBRIC_GEWICHTEN[o];
  }
  const perSoort: Partial<Record<PlafondSoort, number>> = {};
  const overschrijdingen = [...b.overschrijdingen];
  // Afgeleid uit het onderdeel zelf, dus geen bewijs van buiten nodig: het cijfer is het bewijs.
  if (b.onderdelen.volledigheid < VOLLEDIGHEID_MIN_VOOR_8 && !overschrijdingen.some((o) => o.soort === "volledigheid_onder_grens")) {
    overschrijdingen.push({ soort: "volledigheid_onder_grens", bewijs: `volledigheid ${rond1(b.onderdelen.volledigheid)} < ${VOLLEDIGHEID_MIN_VOOR_8}` });
  }
  for (const o of overschrijdingen) {
    if (!(o.soort in PLAFONDS)) throw new Error(`analyse-rubric: onbekende plafondsoort ${String(o.soort)}`);
    if (!o.bewijs || !o.bewijs.trim()) throw new Error(`analyse-rubric: plafond ${o.soort} zonder bewijs`);
    perSoort[o.soort] = (perSoort[o.soort] ?? 0) + 1;
  }
  const soorten = Object.keys(perSoort) as PlafondSoort[];
  const plafond = soorten.length ? Math.min(...soorten.map((s) => PLAFONDS[s].max)) : null;
  const bindend = plafond === null ? [] : soorten.filter((s) => PLAFONDS[s].max === plafond);
  const eind = rond1(plafond === null ? gewogen : Math.min(gewogen, plafond));
  return { gewogen: rond1(gewogen), plafond, bindend, eind, perSoort };
}

/** Een regel tekst voor een rapport: "3,1 (plafond 4: hoofddiagnose_fout; gewogen 5,2)". */
export function rubricRegel(u: RubricUitslag): string {
  const nl = (n: number) => n.toFixed(1).replace(".", ",");
  if (u.plafond === null) return `${nl(u.eind)} (geen plafond; gewogen ${nl(u.gewogen)})`;
  return `${nl(u.eind)} (plafond ${String(u.plafond).replace(".", ",")}: ${u.bindend.join(", ")}; gewogen ${nl(u.gewogen)})`;
}

// ── Kandidaat: hoofddiagnose onvolledig ─────────────────────────────────────
//
// De detectoren van de maandanalyse geven hooguit twee hoofddiagnoses (lib/analysis/maand-v3/format.ts,
// hoofddiagnoses: de meting eerst, dan de structuur). Noemt de tekst de eerste wel en een volgende niet, dan is
// de hoofddiagnose ONVOLLEDIG; noemt hij de eerste niet, dan is dat een zaak voor hoofddiagnose_fout (de jury
// beslist, want een andere hoofddiagnose kan ook terecht zijn). Een kandidaat, zoals acuutZonderUitschieter: de
// beoordelaar bevestigt.

/** Woorden waarmee een tekst een hoofddiagnose noemt, per detector van de maandanalyse. */
export const HOOFDDIAGNOSE_TERMEN: Readonly<Record<string, RegExp>> = {
  meting: /\b(?:meting|meetfout\w*|tracking|conversiemeting|conversiewaarde|conversieactie\w*|waarde\s+per\s+conversie)\b/i,
  structuur: /\b(?:versnipper\w*|gefragmenteerd\w*|fragmentatie|samenvoeg\w*|samen\s+te\s+voegen|bundel\w*|te\s+weinig\s+conversies\s+per\s+campagne)\b/i,
  verlies: /\bverliespost\w*|\bveel\s+hogere\s+kosten\s+per\s+conversie\b/i,
  breuk: /\bbreuk\w*|\bingestort\b/i,
  aanbod: /\baanbod\b|\bgeschikte\s+vertoningen\b/i,
};

/**
 * Het deel van een analyse waarop de kandidaat leest: de samenvatting. Een tekst met koppen geeft alleen de
 * secties onder een samenvattingskop (het eigen format: "Samenvatting"; de opbouw van vóór blok C: "Primary
 * thread", "Root cause", "Supporting evidence"), plus wat vóór de eerste kop staat. Zonder zo'n kop: de hele
 * tekst ZONDER "Wat we nu bewust niet doen" (de vaste niet-doenregel "Geen campagnes samenvoegen zonder
 * voorwaarde" is geen structuurdiagnose; review C-c, punt 8).
 */
// Jury maandrun 18 december 2026, verbeterpunt 3: de klantversie ("In het kort") is ook een samenvatting; de Samenvatting
// herhaalt haar regels niet meer.
export const SAMENVATTING_KOP = /^##\s+(?:Samenvatting|In het kort|Wat er speelt|Primary thread|Root cause|Supporting evidence)\b/i;
export function samenvattingVan(tekst: string): string {
  const secties = tekst.split(/^(?=##\s)/m);
  // Review r11, punt 10: van "In het kort" alleen de kern, niet de acties en vragen eronder ("Wat we gaan doen": een actie met
  // "samenvoegen" telde anders als een samenvatting die de structuurdiagnose noemt).
  const kop = secties.filter((d) => SAMENVATTING_KOP.test(d))
    .map((d) => (/^##\s+In het kort\b/i.test(d) ? d.split(/^\*\*(?:Wat we gaan doen|Wat we van u willen weten)\*\*/m)[0] : d));
  if (kop.length > 0) return [secties[0].startsWith("##") ? "" : secties[0], ...kop].join("\n");
  return secties.filter((d) => !/^##\s+Wat we nu bewust niet doen\b/i.test(d)).join("");
}

/** Noemt de tekst deze detector, met een term die niet ontkend is ("niet samenvoegen", "geen ... samenvoegen")? */
function noemtHoofddiagnose(detector: string, tekst: string): boolean {
  const re = HOOFDDIAGNOSE_TERMEN[detector];
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
  for (const m of tekst.matchAll(g)) {
    // De ontkenning binnen dezelfde zin: alleen de tekst sinds het laatste zinseinde of de laatste regel.
    const ervoor = tekst.slice(0, m.index ?? 0).split(/[.!?\n]/).pop() ?? "";
    if (!isOntkend(ervoor)) return true;
  }
  return false;
}

/**
 * De overschrijding hoofddiagnose_onvolledig, of null. `verwacht`: de hoofddiagnoses van de detectoren in hun
 * volgorde (hoofddiagnoses() van format.ts); `tekst`: de analyse of alleen de samenvatting. Gelezen wordt
 * alleen de samenvatting (samenvattingVan): op de hele tekst noemt vrijwel elke analyse "conversiewaarde", en
 * de vaste niet-doenregel noemt "samenvoegen". Een ontkende term telt niet. Null als er maar één verwacht
 * wordt, als de eerste ontbreekt (dat is geen onvolledigheid maar mogelijk een foute hoofddiagnose), of als
 * alle verwachte genoemd zijn. Een detector zonder termen telt niet.
 *
 * Nagekeken op de opgeslagen tekst van de maandrun van 8 december (de "full"-sectie, alleen gelezen, niet in de
 * repo): de samenvatting noemt de meting en geen structuurterm, ook niet in de rest van de tekst; de kandidaat
 * slaat aan, zoals hij hoort.
 */
export function hoofddiagnoseOnvolledig(verwacht: readonly string[], tekst: string): PlafondOverschrijding | null {
  const metTermen = verwacht.filter((d) => HOOFDDIAGNOSE_TERMEN[d]);
  if (metTermen.length < 2) return null;
  const samenvatting = samenvattingVan(tekst);
  const noemt = (d: string) => noemtHoofddiagnose(d, samenvatting);
  if (!noemt(metTermen[0])) return null;
  const mist = metTermen.slice(1).filter((d) => !noemt(d));
  if (mist.length === 0) return null;
  return { soort: "hoofddiagnose_onvolledig", bewijs: `de detectoren geven ${metTermen.join(" en ")} als hoofddiagnose; de samenvatting noemt ${metTermen[0]}, maar niet ${mist.join(", ")}` };
}
